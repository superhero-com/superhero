import React, {
  useMemo, useState, useRef, useEffect, useId,
} from 'react';
import { AddressAvatarWithChainName } from '@/@components/Address/AddressAvatarWithChainName';
import { useTranslation } from 'react-i18next';
import { encode, Encoded, Encoding } from '@aeternity/aepp-sdk';
import { useAtom } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import { CONFIG } from '@/config';
import { useTransactionNotification, TxPayloadType, type TxPayload } from '@/features/transaction-notification';
import { waitForTip } from '@/features/social/utils/tipExecution';
import {
  pendingShortTips, shortTipPayload, shortTipSummary, trackShortTip, type ShortTipTarget,
} from '@/features/shorts/shorts-tips';
import { useAccount, useAeSdk } from '../../hooks';
import { toAettos, fromAettos } from '../../libs/dex';
import { Decimal } from '../../libs/decimal';
import AeButton from '../AeButton';
import { IconDiamond } from '../../icons';
import { useChainName } from '../../hooks/useChainName';
import { tipStatusAtom, makeTipKey } from '../../atoms/tipAtoms';
import { trackPostTip } from '../../features/social/utils/pendingTips';
import { track } from '../../lib/journey';

const TipModal = ({
  toAddress,
  onClose,
  payload,
  short,
  onConnect,
}: {
  toAddress: string;
  onClose: () => void;
  payload?: string;
  short?: ShortTipTarget;
  onConnect?: () => unknown;
}) => {
  const { t } = useTranslation();
  const { sdk, activeAccount, activeNetwork } = useAeSdk();
  const { balance } = useAccount();
  const { chainName } = useChainName(toAddress);
  const [, setTipStatus] = useAtom(tipStatusAtom);
  const queryClient = useQueryClient();
  const {
    notifySubmitted, notifyPending, notifyConfirmed, notifyError,
  } = useTransactionNotification();

  const aeBalanceAe = useMemo(() => {
    try {
      return Decimal.from(fromAettos(String(balance || 0), 18));
    } catch {
      return Decimal.from(0);
    }
  }, [balance]);

  const [amount, setAmount] = useState('');
  const [sending, setSending] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const amountInputId = useId();

  // Refs to track polling timers and component mount status
  const timeoutRefs = useRef<Set<NodeJS.Timeout>>(new Set());
  const isMountedRef = useRef(true);

  // Cleanup effect to clear all timers on unmount
  useEffect(() => {
    isMountedRef.current = true;
    const timeouts = timeoutRefs.current;
    return () => {
      isMountedRef.current = false;
      // Clear all pending timeouts
      timeouts.forEach((timeoutId) => clearTimeout(timeoutId));
      timeouts.clear();
    };
  }, []);

  const insufficient = useMemo(() => {
    if (!amount || !activeAccount) return false;
    const v = Number(amount);
    if (!Number.isFinite(v) || v <= 0) return true;
    try {
      return Decimal.from(amount).gt(aeBalanceAe);
    } catch {
      return true;
    }
  }, [amount, aeBalanceAe, activeAccount]);

  const disabled = !activeAccount || !amount || Number(amount) <= 0 || insufficient || sending
    || (!!short && activeAccount === toAddress);

  const handleQuick = (val: string) => setAmount(val);

  async function handleConnect() {
    if (!onConnect || connecting) return;
    setConnecting(true);
    setError(null);
    try {
      await onConnect();
    } catch (e: any) {
      setError(e?.message || t('common.messages.connectWalletFirst'));
    } finally {
      setConnecting(false);
    }
  }

  // removed Max button per request

  async function handleSend() {
    if (disabled) return;
    setSending(true);
    setError(null);
    setTxHash(null);
    // Close the tipping modal before opening the wallet confirmation to avoid stacked modals
    const value = toAettos(amount, 18);
    // Derive postId from payload when in TIP_POST mode so external button can reflect state
    const postIdForKey = (payload && payload.startsWith('TIP_POST:')) ? payload.split(':')[1] : '';
    const tipKey = postIdForKey ? makeTipKey(toAddress, postIdForKey) : '';
    if (tipKey) {
      setTipStatus((s) => ({ ...s, [tipKey]: { status: 'pending', updatedAt: Date.now() } }));
    }
    onClose();
    const notification: TxPayload = { type: TxPayloadType.Tip, id: payload || 'profile', account: activeAccount! };
    notifySubmitted(notification);
    try {
      const memo = short ? shortTipPayload(short) : payload ?? 'TIP_PROFILE';
      if (short) {
        if (short.network !== CONFIG.NETWORK || activeNetwork.networkId !== short.network
          || (await sdk.getNodeInfo()).nodeNetworkId !== short.network) throw new Error('Connect your wallet to the Shorts network');
        if (activeAccount === toAddress) throw new Error('You cannot tip your own Short');
        if (pendingShortTips(short).length >= 20) throw new Error('Wait for your earlier tips to finish indexing');
        const summary = await shortTipSummary(short);
        if (summary.creator !== toAddress) throw new Error('Short creator changed. Reload the video before tipping.');
      }
      const res: any = await sdk.spend?.(
        value.toString() as any,
        toAddress as Encoded.AccountAddress,
        {
          payload: encode(new TextEncoder().encode(memo), Encoding.Bytearray),
          waitMined: false,
          confirm: false,
        },
      );
      const hash = res?.hash || res?.transactionHash || res?.tx?.hash || null;
      if (!hash) throw new Error('The wallet did not return a tip transaction hash');
      const receipt = {
        txHash: hash,
        account: activeAccount!,
        recipient: toAddress,
        amount: value.toString(),
        payload: memo,
        network: CONFIG.NETWORK,
      };
      const pendingNotification = { ...notification, id: hash };
      notifyPending(pendingNotification);
      if (short) {
        trackShortTip(receipt, short);
        return;
      }
      await waitForTip(receipt);
      notifyConfirmed(pendingNotification);
      setTxHash(hash);
      track('tip_sent');
      if (tipKey) {
        setTipStatus((s) => ({
          ...s,
          [tipKey]: { status: 'success', updatedAt: Date.now() },
        }));
        // Ensure the button reflects the new total immediately by optimistically updating cache
        // Normalize postId the same way usePostTipSummary does to ensure cache key matches
        const normalizePostIdV3 = (postId: string): string => (
          String(postId).endsWith('_v3') ? String(postId) : `${postId}_v3`
        );
        const idV3 = postIdForKey ? normalizePostIdV3(postIdForKey) : null;
        if (idV3) {
          // Read the cache value ONCE before any optimistic updates to ensure accurate expectedTotal calculation
          // This prevents issues when multiple tips are sent rapidly - each tip calculates expectedTotal
          // based on the actual backend value, not an optimistically updated value from a previous tip
          const currentCacheData = queryClient.getQueryData<{ totalTips?: string }>(
            ['post-tip-summary', idV3],
          );
          const baseTotal = currentCacheData?.totalTips != null
            ? Number(currentCacheData.totalTips)
            : 0;
          const baseTotalNum = Number.isFinite(baseTotal) ? baseTotal : 0;
          const delta = Number(amount);
          const deltaNum = Number.isFinite(delta) ? delta : 0;

          // Calculate expectedTotal based on the base value (before optimistic update)
          const expectedTotal = baseTotalNum + deltaNum;

          // Optimistic bump: add the sent amount to current cached summary if present
          // This ensures immediate UI update before backend processes the transaction
          // Using updater function ensures React Query properly detects the change
          queryClient.setQueryData<{ totalTips?: string }>(
            ['post-tip-summary', idV3],
            (old) => {
              const currentNum = old?.totalTips != null ? Number(old.totalTips) : 0;
              const sum = (Number.isFinite(currentNum) ? currentNum : 0) + deltaNum;
              return { totalTips: String(sum) } as { totalTips?: string };
            },
          );

          // Kept until the backend counts it, reloads included: a total
          // loaded without it meanwhile is raised back to this one, and the
          // real total is fetched once it lands. The backend never counts a
          // tip to yourself, so there is nothing to wait for then.
          if (hash && activeAccount && toAddress !== activeAccount) {
            trackPostTip({
              account: activeAccount,
              txHash: hash,
              postId: idV3,
              amount: String(deltaNum),
              expectedTotal,
            });
          }
        }
        // Auto-reset success state after 2.5s
        const successResetTimeoutId = setTimeout(() => {
          timeoutRefs.current.delete(successResetTimeoutId);
          if (isMountedRef.current) {
            setTipStatus((s) => {
              const current = s[tipKey];
              if (!current || current.status !== 'success') return s;
              const next = { ...s } as any;
              delete next[tipKey];
              return next;
            });
          }
        }, 2500);
        timeoutRefs.current.add(successResetTimeoutId);
      }
    } catch (e: any) {
      notifyError(e?.message || t('common.modals.tip.failedToSend'), notification);
      setError(e?.message || t('common.modals.tip.failedToSend'));
      if (tipKey) {
        setTipStatus((s) => ({ ...s, [tipKey]: { status: 'error', updatedAt: Date.now() } }));
        const errorResetTimeoutId = setTimeout(() => {
          timeoutRefs.current.delete(errorResetTimeoutId);
          if (isMountedRef.current) {
            setTipStatus((s) => {
              const current = s[tipKey];
              if (!current || current.status !== 'error') return s;
              const next = { ...s } as any;
              delete next[tipKey];
              return next;
            });
          }
        }, 2500);
        timeoutRefs.current.add(errorResetTimeoutId);
      }
    } finally {
      setSending(false);
    }
  }

  const explorerTxUrl = useMemo(() => {
    if (!txHash) return '';
    const base = activeNetwork?.explorerUrl?.replace(/\/$/, '') || '';
    return base ? `${base}/transactions/${txHash}` : '';
  }, [txHash, activeNetwork]);

  return (
    <div className="w-full">
      {/* Stylish header */}
      <div className="relative overflow-hidden rounded-2xl p-4 mb-4 border border-white/10 bg-gradient-to-br from-white/[0.06] to-white/[0.02] backdrop-blur-xl">
        <div
          className="absolute -top-10 -right-10 w-40 h-40 rounded-full opacity-20 blur-2xl"
          style={{ background: 'radial-gradient( circle at 30% 30%, #1161FE 0%, rgba(17,97,254,0) 60% )' }}
        />
        <div className="flex items-center gap-3 relative">
          <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 grid place-items-center">
            <IconDiamond className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-white text-lg font-semibold leading-tight">{t('common.titles.sendATip')}</div>
            <div className="flex items-center gap-3 mt-2">
              <AddressAvatarWithChainName
                address={toAddress}
                size={36}
                showAddressAndChainName={false}
                isHoverEnabled={false}
              />
              <div className="min-w-0">
                {chainName && (
                  <div className="text-white/90 text-xs font-semibold truncate">{chainName}</div>
                )}
                <div className="text-white/60 text-[11px] break-all truncate">{toAddress}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Success state */}
      {txHash && (
        <div className="mb-4 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-sm">
          {t('common.modals.tip.tipSentSuccessfully')}
          {explorerTxUrl && (
            <a href={explorerTxUrl} target="_blank" rel="noreferrer" className="underline ml-1">{t('common.modals.tip.viewOnExplorer')}</a>
          )}
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="mb-3 p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* Form card */}
      <div className="rounded-2xl p-4 border border-white/10 bg-white/[0.03] backdrop-blur-lg">
        <div className="flex items-center justify-between text-xs text-white/70 mb-2">
          <span>{t('common.labels.balance')}</span>
          <span>
            {activeAccount ? aeBalanceAe.prettify() : '—'}
            {' '}
            AE
          </span>
        </div>

        <div className="grid gap-2">
          <label htmlFor={amountInputId} className="grid gap-1">
            <span className="text-xs text-white/70">{t('common.modals.tip.amountAe')}</span>
            <div className="flex items-center gap-2">
              <input
                id={amountInputId}
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.0"
                className="flex-1 min-w-0 w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-white text-base focus:border-[#4ecdc4] focus:outline-none"
              />
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {['1', '10', '100', '500'].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={amount === value}
                onClick={() => handleQuick(value)}
                className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.06] text-white/90 text-xs hover:bg-white/[0.1] aria-pressed:border-[#4ecdc4] aria-pressed:bg-[#4ecdc4]/15 transition-colors"
              >
                {value}
                {' AE'}
              </button>
            ))}
          </div>

          {insufficient && (
            <div className="text-xs text-red-400">{t('common.modals.tip.insufficientBalance')}</div>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 mt-4">
        {!activeAccount && onConnect ? (
          <AeButton onClick={handleConnect} disabled={connecting} loading={connecting}>
            {t('common.buttons.connectWallet')}
          </AeButton>
        ) : (
          <AeButton onClick={handleSend} disabled={disabled} loading={sending}>
            {txHash ? t('common.modals.tip.sendAgain') : t('common.modals.tip.sendTip')}
          </AeButton>
        )}
        <AeButton variant="ghost" onClick={onClose}>
          {txHash ? t('common.buttons.close') : t('common.buttons.cancel')}
        </AeButton>
      </div>
    </div>
  );
};

export default TipModal;
