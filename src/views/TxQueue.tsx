import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { useAtom } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import {
  TX_QUEUE_ACK_CHANNEL,
  TX_QUEUE_REQUEST_PREFIX,
  TX_QUEUE_RESULT_PREFIX,
  type MessageSignRequest,
  transactionsQueueAtom,
} from '../atoms/txQueueAtoms';
import { SuperheroApi } from '../api/backend';
import { safeLocalStringStorage } from '../utils/jotaiSafeLocalStorage';
import {
  normalizeLinkSignature,
  verifyLinkMessageSignature,
} from '../utils/signLinkMessage';
import i18n from '../i18n';
import { CURRENT_NETWORK } from '../utils/constants';
import {
  TX_QUEUE_ACK_MESSAGE,
  TX_QUEUE_RESULT_MESSAGE,
  createQueueChannel,
  isSignRequestDone,
} from '../utils/txQueueRelay';

const RELAY_ACK_TIMEOUT_MS = 1500;

const getSafeReturnPath = (returnUrl: unknown) => {
  if (typeof returnUrl !== 'string' || !returnUrl.trim()) return '/';

  try {
    const url = new URL(returnUrl, window.location.origin);
    if (url.origin !== window.location.origin) return '/';
    return `${url.pathname}${url.search}${url.hash}` || '/';
  } catch {
    return '/';
  }
};

const normalizeSignedTx = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/\s/g, '+');
  if (!trimmed || trimmed === '{transaction}' || trimmed === 'undefined' || trimmed === 'null') {
    return undefined;
  }
  return trimmed.startsWith('tx_') ? trimmed : undefined;
};

const normalizeSignature = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '{signature}' || trimmed === 'undefined' || trimmed === 'null') {
    return undefined;
  }
  return trimmed;
};

const parseMessageSignRequest = (raw: string | null): MessageSignRequest | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MessageSignRequest>;
    const isAddressLinkType = (
      parsed.type === 'address-link-x-submit'
      || parsed.type === 'address-link-x-unclaim'
      || parsed.type === 'address-link-bio-submit'
      || parsed.type === 'address-link-bio-unclaim'
      || parsed.type === 'address-link-prefaens-submit'
      || parsed.type === 'address-link-prefaens-unclaim'
      || parsed.type === 'address-link-site-submit'
      || parsed.type === 'address-link-site-unclaim'
    );
    if (
      isAddressLinkType
      && typeof parsed.address === 'string'
      && typeof parsed.message === 'string'
      && typeof parsed.nonce === 'number'
    ) {
      return parsed as MessageSignRequest;
    }
    if (
      parsed.type === 'profile-update'
      && typeof parsed.address === 'string'
      && typeof parsed.message === 'string'
      && parsed.payload != null
      && typeof parsed.payload === 'object'
    ) {
      return parsed as MessageSignRequest;
    }
    if (
      parsed.type === 'profile-chain-name-claim'
      && typeof parsed.address === 'string'
      && typeof parsed.message === 'string'
      && typeof parsed.name === 'string'
      && typeof parsed.challenge_nonce === 'string'
      && typeof parsed.challenge_expires_at === 'string'
    ) {
      return parsed as MessageSignRequest;
    }
  } catch {
    // ignore malformed persisted queue data
  }
  return null;
};

const submitMessageSignRequest = async (
  request: MessageSignRequest,
  rawSignature: string,
) => {
  const signature = normalizeLinkSignature(rawSignature);
  const isValid = verifyLinkMessageSignature(request.address, request.message, signature);
  if (!isValid) {
    throw new Error(i18n.t('common.messages.signatureVerificationFailed'));
  }

  if (request.type === 'profile-update') {
    await SuperheroApi.updateProfile(request.address, {
      ...request.payload,
      challenge: request.message,
      signature,
    });
    return;
  }

  if (request.type === 'profile-chain-name-claim') {
    await SuperheroApi.claimChainName({
      address: request.address,
      name: request.name,
      challenge_nonce: request.challenge_nonce,
      challenge_expires_at: request.challenge_expires_at,
      signature_hex: signature,
    });
    return;
  }

  if (request.type === 'address-link-x-submit') {
    await SuperheroApi.submitXAddressLink({
      address: request.address,
      value: request.value,
      nonce: request.nonce,
      signature,
      verification_token: request.verification_token,
    });
    return;
  }

  if (request.type === 'address-link-bio-submit') {
    await SuperheroApi.submitBioAddressLink({
      address: request.address,
      value: request.value,
      nonce: request.nonce,
      signature,
      verification_token: request.verification_token,
    });
    return;
  }

  if (request.type === 'address-link-bio-unclaim') {
    await SuperheroApi.submitBioAddressLinkUnclaim({
      address: request.address,
      nonce: request.nonce,
      signature,
    });
    return;
  }

  if (request.type === 'address-link-prefaens-submit') {
    await SuperheroApi.submitPreferredAensNameAddressLink({
      address: request.address,
      value: request.value,
      nonce: request.nonce,
      signature,
      verification_token: request.verification_token,
    });
    return;
  }

  if (request.type === 'address-link-prefaens-unclaim') {
    await SuperheroApi.submitPreferredAensNameAddressLinkUnclaim({
      address: request.address,
      nonce: request.nonce,
      signature,
    });
    return;
  }

  if (request.type === 'address-link-site-submit') {
    await SuperheroApi.submitSiteAddressLink({
      address: request.address,
      value: request.value,
      nonce: request.nonce,
      signature,
      verification_token: request.verification_token,
    });
    return;
  }

  if (request.type === 'address-link-site-unclaim') {
    await SuperheroApi.submitSiteAddressLinkUnclaim({
      address: request.address,
      nonce: request.nonce,
      signature,
    });
    return;
  }

  await SuperheroApi.submitXAddressLinkUnclaim({
    address: request.address,
    nonce: request.nonce,
    signature,
  });
};

const TxQueue = () => {
  const { t } = useTranslation('transactions');
  const { t: tCommon } = useTranslation('common');
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [, setTransactionsQueue] = useAtom(transactionsQueueAtom);
  const [messageResult, setMessageResult] = useState<{
    status: 'success' | 'error';
    message: string;
    address?: string;
  } | null>(null);

  const [recoveryResponse, setRecoveryResponse] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState('');

  const query = useMemo(
    () => Object.fromEntries(new URLSearchParams(location.search).entries()),
    [location.search],
  );

  const signedTx = useMemo(() => normalizeSignedTx(
    (query as any).transaction
    ?? (query as any).signedTransaction
    ?? (query as any).signed_tx
    ?? (query as any).tx,
  ), [query]);

  const signature = useMemo(
    () => normalizeSignature((query as any).signature),
    [query],
  );

  const status = useMemo(
    () => String((query as any).status || '').toLowerCase(),
    [query],
  );

  useEffect(() => {
    let timer: number | undefined;
    let ackChannel: BroadcastChannel | null = null;
    let acked = false;
    let fallbackStarted = false;
    let messageHandler: ((event: MessageEvent) => void) | undefined;

    if (id) {
      const leaveQueue = (targetPath = getSafeReturnPath((query as any).returnUrl)) => {
        window.close();
        if (!window.closed) {
          navigate(targetPath, { replace: true });
        }
      };

      ackChannel = createQueueChannel(TX_QUEUE_ACK_CHANNEL);
      if (ackChannel) {
        ackChannel.onmessage = (event) => {
          if (event.data?.id !== id) return;
          acked = true;
          if (timer) window.clearTimeout(timer);
          leaveQueue();
        };
      }

      messageHandler = (event: MessageEvent) => {
        if (event.origin !== window.location.origin || event.source !== window.opener
          || event.data?.type !== TX_QUEUE_ACK_MESSAGE || event.data?.id !== id) return;
        acked = true;
        if (timer) window.clearTimeout(timer);
        leaveQueue();
      };
      window.addEventListener('message', messageHandler);

      // Update the transactions queue
      const isCompleted = status === 'completed' && Boolean(signedTx || signature);
      setTransactionsQueue((prevQueue) => ({
        ...prevQueue,
        [id]: {
          ...prevQueue[id], // Keep existing data
          ...query, // Merge in new query data
          ...(signedTx ? { transaction: signedTx } : {}),
          ...(signature ? { signature } : {}),
          ...(isCompleted ? { status: 'completed' } : {}),
          ...(status === 'completed' && !signedTx && !signature ? { status: 'cancelled' } : {}),
        } as any, // Using any here because query can contain various properties
      }));
      safeLocalStringStorage.setItem(
        `${TX_QUEUE_RESULT_PREFIX}${id}`,
        JSON.stringify({
          ...query,
          ...(signedTx ? { transaction: signedTx } : {}),
          ...(signature ? { signature } : {}),
          ...(isCompleted ? { status: 'completed' } : {}),
          ...(status === 'completed' && !signedTx && !signature ? { status: 'cancelled' } : {}),
        }),
      );

      const response = {
        type: TX_QUEUE_RESULT_MESSAGE,
        id,
        networkId: query.networkId || CURRENT_NETWORK.networkId,
        status: isCompleted && signedTx ? 'completed' : 'cancelled',
        ...(signedTx ? { transaction: signedTx } : {}),
      };
      const isTransactionCallback = Boolean(signedTx) || query.relay === 'transaction';
      if (isTransactionCallback) {
        try { window.opener?.postMessage(response, window.location.origin); } catch {
          // Storage, BroadcastChannel or explicit recovery can still deliver the response.
        }
      }

      timer = window.setTimeout(async () => {
        if (acked) return;
        if (isTransactionCallback) {
          if (isSignRequestDone(id)) {
            leaveQueue();
            return;
          }
          // No ACK can mean an isolated, suspended or closed tab. Never submit
          // here: only the original caller can validate/journal/submit its action.
          setRecoveryResponse(JSON.stringify(response));
          return;
        }

        const storedRequestKey = `${TX_QUEUE_REQUEST_PREFIX}${id}`;
        const request = parseMessageSignRequest(safeLocalStringStorage.getItem(storedRequestKey));
        if (!request || !signature || window.opener) {
          leaveQueue();
          return;
        }

        if (fallbackStarted) return;
        fallbackStarted = true;

        try {
          await submitMessageSignRequest(request, signature);
          safeLocalStringStorage.removeItem(storedRequestKey);
          safeLocalStringStorage.removeItem(`${TX_QUEUE_RESULT_PREFIX}${id}`);
          // The request was completed here (standalone tab, no opener polling), so the
          // account/profile caches that drive the profile page are stale. Invalidate them
          // before the user navigates back so links (X, bio, site, .chain) show up without
          // a manual refresh.
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['AccountsService.getAccount', request.address] }),
            queryClient.invalidateQueries({ queryKey: ['SuperheroApi.getProfile', request.address] }),
          ]);
          setMessageResult({
            status: 'success',
            address: request.address,
            message: (() => {
              if (request.type === 'profile-update') return tCommon('messages.profileUpdated');
              if (request.type === 'profile-chain-name-claim') return tCommon('messages.chainNameClaimStarted');
              if (request.type === 'address-link-x-submit') return tCommon('messages.xCallbackSuccess');
              if (request.type === 'address-link-x-unclaim') return tCommon('messages.xCallbackUnlinkSuccess');
              if (request.type === 'address-link-bio-submit') return tCommon('messages.bioLinkSuccess');
              if (request.type === 'address-link-bio-unclaim') return tCommon('messages.bioUnlinkSuccess');
              if (request.type === 'address-link-prefaens-submit') {
                return tCommon('messages.preferredNameLinkSuccess');
              }
              if (request.type === 'address-link-site-submit') return tCommon('messages.siteLinkSuccess');
              if (request.type === 'address-link-site-unclaim') return tCommon('messages.siteUnlinkSuccess');
              return tCommon('messages.preferredNameUnlinkSuccess');
            })(),
          });
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error('[tx-queue] failed to resume message signing request', error);
          setMessageResult({
            status: 'error',
            address: request.address,
            message: error instanceof Error
              ? error.message
              : String(error || tCommon('messages.requestFailed')),
          });
        }
      }, RELAY_ACK_TIMEOUT_MS);
    }

    return () => {
      if (timer) window.clearTimeout(timer);
      ackChannel?.close();
      if (messageHandler) window.removeEventListener('message', messageHandler);
    };
  }, [
    id,
    navigate,
    query,
    signature,
    signedTx,
    status,
    setTransactionsQueue,
    tCommon,
    queryClient,
  ]);

  if (recoveryResponse) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center px-6 py-8">
        <div className="w-full max-w-md space-y-4">
          <h1 className="text-xl font-semibold">{tCommon('walletRelay.returnTitle')}</h1>
          <p className="text-white/80">{tCommon('walletRelay.returnHelp')}</p>
          <label className="block text-sm" htmlFor="wallet-response">{tCommon('walletRelay.responseLabel')}</label>
          <textarea
            id="wallet-response"
            readOnly
            value={recoveryResponse}
            onFocus={(event) => event.currentTarget.select()}
            rows={4}
            className="w-full rounded-lg bg-black/30 p-3 text-sm break-all border border-white/20"
          />
          <button
            type="button"
            className="rounded-lg bg-blue-600 px-4 py-3 text-white"
            onClick={async () => {
              try {
                if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                await navigator.clipboard.writeText(recoveryResponse);
                setCopyMessage(tCommon('walletRelay.copied'));
              } catch {
                setCopyMessage(tCommon('walletRelay.selectToCopy'));
              }
            }}
          >
            {tCommon('walletRelay.copy')}
          </button>
          <p role="status" className="text-sm text-white/80">{copyMessage}</p>
        </div>
      </div>
    );
  }

  if (messageResult) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center px-6 text-center">
        <div className="space-y-4">
          <p className={messageResult.status === 'success' ? 'text-white/80 text-lg' : 'text-red-300 text-lg'}>
            {messageResult.message}
          </p>
          {messageResult.address && (
            <button
              type="button"
              className="text-blue-300 underline"
              onClick={() => navigate(`/users/${messageResult.address}`)}
            >
              {tCommon('messages.xCallbackGoToProfile')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center">
      <div className="text-white/80 text-lg">
        {t('processingTransaction')}
      </div>
    </div>
  );
};

export default TxQueue;
