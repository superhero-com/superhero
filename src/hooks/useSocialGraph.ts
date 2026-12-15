import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Contract, type ContractMethodsBase, type Encoded } from '@aeternity/aepp-sdk';
import { SocialGraphService } from '../api/generated';
import SOCIAL_CONTRACT_ACI from '../api/SocialContractACI.json';
import i18n from '../i18n';
import { useAeSdk } from './useAeSdk';
import { CONFIG } from '../config';
import { OpenAPI } from '../api/generated/core/OpenAPI';
import { getCurrentSocialGraphConfig, getSocialGraphCounts, withSocialGraphTimeout } from '../api/socialGraphPolicy';
import { useTransactionNotification, TxPayloadType, type TxPayload } from '../features/transaction-notification';
import { nearbySocialAction } from '../features/proximity/revocations';
import { subscribeSocialGraphQueries } from '../libs/socialGraphUpdates';
import { pinSigner } from '../utils/pinSigner';
import { classifySocialGraphError, type SocialGraphAction } from '../utils/socialGraph';

export const socialGraphScope = () => [CONFIG.NETWORK, OpenAPI.BASE];
const configKey = () => ['SocialGraphService.getConfig', ...socialGraphScope()];
export const relationshipKey = (from?: string, to?: string, contract?: string) => [
  'SocialGraphService.relationship', ...socialGraphScope(), contract, from, to,
];
export const graphCountsKey = (address?: string, contract?: string) => [
  'SocialGraphCounts', ...socialGraphScope(), contract, address,
];

type SocialContractMethods = ContractMethodsBase & {
  follow: (target: Encoded.AccountAddress) => void;
  unfollow: (target: Encoded.AccountAddress) => void;
  block: (target: Encoded.AccountAddress) => void;
  unblock: (target: Encoded.AccountAddress) => void;
};

/**
 * Contract caps (max_following, max_blocked, follow_cooldown) and the indexed
 * contract identity. Policy refreshes on socket updates and again before signing.
 */
export function useSocialGraphConfig() {
  const client = useQueryClient();
  useEffect(() => subscribeSocialGraphQueries(client, CONFIG.NETWORK, OpenAPI.BASE), [client]);
  return useQuery({
    queryKey: configKey(),
    queryFn: getCurrentSocialGraphConfig,
    staleTime: 15_000,
    retry: 1,
  });
}

export function useSocialGraphCounts(address?: string) {
  const client = useQueryClient();
  const configQuery = useSocialGraphConfig();
  const config = configQuery.data;
  const key = graphCountsKey(address, config?.contract_address);
  const countsQuery = useQuery({
    queryKey: key,
    enabled: !!address?.startsWith('ak_') && !!config?.contract_address,
    queryFn: () => getSocialGraphCounts(address!, config!.network_id, config!.contract_address),
    staleTime: 10_000,
    retry: 1,
  });
  let countsStatus: 'loading' | 'ready' | 'error' = 'ready';
  if ((configQuery.isError && !configQuery.isFetching)
    || (countsQuery.isError && !countsQuery.isFetching)) {
    countsStatus = 'error';
  } else if (configQuery.isPending || countsQuery.isPending || countsQuery.isFetching) {
    countsStatus = 'loading';
  }
  const retryCounts = () => Promise.all([
    client.invalidateQueries({ queryKey: configKey() }),
    client.invalidateQueries({ queryKey: key }),
  ]);
  return { ...countsQuery, countsStatus, retryCounts };
}

/**
 * Pair-wise relationship, served uncached by the API. This — not the 10-minute
 * cached account route — is what drives the button state.
 */
export function useRelationship(from?: string, to?: string, contract?: string) {
  const enabled = !!from && !!to && !!contract && from !== to;
  return useQuery({
    queryKey: relationshipKey(from, to, contract),
    queryFn: () => withSocialGraphTimeout(
      SocialGraphService.getSocialGraphRelationship({ from: from!, to: to! }),
    ),
    enabled,
    staleTime: 15_000,
  });
}

export type SocialGraphSurfaceError = { message: string; offerUnblock?: boolean };

/**
 * Follow / unfollow / block / unblock for `targetAddress` from the connected
 * account. Every mutation is an on-chain write signed by the selected wallet.
 * It prechecks first to avoid known failures. Counts come from the committed
 * projection and refresh on websocket updates, without speculative increments.
 */
export function useSocialGraph(targetAddress?: string) {
  const { activeAccount, sdk, isActiveAccount } = useAeSdk();
  const {
    notifySubmitted, notifyConfirmed, notifyError, dismissNotification,
  } = useTransactionNotification();
  const queryClient = useQueryClient();

  const viewer = (activeAccount as string | undefined) || undefined;

  const configQuery = useSocialGraphConfig();
  const config = configQuery.data;
  const relationshipQuery = useRelationship(viewer, targetAddress, config?.contract_address);
  const relationship = relationshipQuery.data;

  const [pendingAction, setPendingAction] = useState<SocialGraphAction | null>(null);
  const [scopedError, setScopedError] = useState<{
    viewer?: string;
    targetAddress?: string;
    error: SocialGraphSurfaceError;
  } | null>(null);
  const error = scopedError
    && scopedError.viewer === viewer
    && scopedError.targetAddress === targetAddress
    ? scopedError.error
    : null;

  const isSelf = !!viewer && viewer === targetAddress;
  const isFollowing = !!relationship?.a_follows_b;
  const hasBlocked = !!relationship?.a_blocked_b;

  const applyOptimistic = useCallback(
    (action: SocialGraphAction) => {
      if (!viewer || !targetAddress) return;

      const queryKey = relationshipKey(viewer, targetAddress, config?.contract_address);
      queryClient.setQueryData(queryKey, (prev: any) => {
        const base = prev ?? {
          a_follows_b: false, b_follows_a: false, a_blocked_b: false, b_blocked_a: false,
        };
        switch (action) {
          case 'follow': return { ...base, a_follows_b: true };
          case 'unfollow': return { ...base, a_follows_b: false };
          // Blocking severs follows in both directions (contract cascade).
          case 'block': return {
            ...base, a_blocked_b: true, a_follows_b: false, b_follows_a: false,
          };
          case 'unblock': return { ...base, a_blocked_b: false };
          default: return base;
        }
      });
    },
    [queryClient, targetAddress, viewer, config?.contract_address],
  );

  const handleError = useCallback(
    (err: unknown, payload?: TxPayload) => {
      const info = classifySocialGraphError(err, config);
      if (info.kind !== 'surface') {
        if (info.kind === 'silent') {
          queryClient.invalidateQueries({
            queryKey: relationshipKey(viewer, targetAddress, config?.contract_address),
          });
        }
        if (payload) dismissNotification();
        return;
      }
      const message = i18n.t(`common.${info.messageKey}`, info.values ?? {}) as string;
      setScopedError({
        viewer, targetAddress, error: { message, offerUnblock: info.offerUnblock },
      });
      if (payload) {
        const notificationMessage = info.messageKey === 'socialGraph.errors.insufficientFunds'
          ? i18n.t('common.socialGraph.errors.insufficientFundsUnknown')
          : message;
        notifyError(notificationMessage, payload);
      }
    },
    [config, dismissNotification, notifyError, queryClient, targetAddress, viewer],
  );

  const runAction = useCallback(
    async (action: SocialGraphAction) => {
      if (!viewer || !targetAddress || isSelf || !config?.contract_address) return;
      setScopedError(null);
      setPendingAction(action);
      const payload = { type: TxPayloadType.SocialGraph, action, targetAddress };
      try {
        const signer = pinSigner(sdk, viewer, isActiveAccount);
        const fresh = await getCurrentSocialGraphConfig();
        queryClient.setQueryData(configKey(), fresh);
        if (
          fresh.contract_address !== config.contract_address
          || fresh.network_id !== config.network_id
        ) {
          throw new Error('CONTRACT_CHANGED');
        }
        if (
          fresh.network_id !== CONFIG.NETWORK
          || (await signer.getNodeInfo()).nodeNetworkId !== fresh.network_id
        ) {
          throw new Error('WRONG_NETWORK');
        }
        if (fresh.frozen) throw new Error('FROZEN');
        if (fresh.importing) throw new Error('IMPORTING');

        // Advisory precheck: do not ask the user to sign a doomed transaction.
        try {
          await withSocialGraphTimeout(SocialGraphService.precheckSocialGraphAction({
            requestBody: { action: action as any, from: viewer, to: targetAddress },
          }));
        } catch (precheckError) {
          handleError(precheckError);
          return;
        }

        const contractOptions = {
          ...signer.getContext(),
          aci: SOCIAL_CONTRACT_ACI as any,
          address: config.contract_address as Encoded.ContractAddress,
          checkBalanceBeforeSigning: true,
        };
        const contract = await Contract.initialize<SocialContractMethods>(contractOptions);
        const updateNearby = nearbySocialAction(CONFIG.NETWORK, viewer, targetAddress, action);
        notifySubmitted(payload);
        await contract[action](targetAddress as Encoded.AccountAddress);
        await updateNearby?.().catch((nearbyError: unknown) => {
          // eslint-disable-next-line no-console
          console.warn('[nearby] relationship', nearbyError);
        });
        notifyConfirmed(payload);

        await queryClient.cancelQueries({
          queryKey: relationshipKey(viewer, targetAddress, config?.contract_address),
        });
        applyOptimistic(action);
        queryClient.invalidateQueries({
          queryKey: graphCountsKey(targetAddress, config.contract_address),
        });
        queryClient.invalidateQueries({
          queryKey: graphCountsKey(viewer, config.contract_address),
        });
        queryClient.invalidateQueries({ queryKey: ['SocialGraphConnections'] });
        // The committed projection push (or reconnect/focus) refreshes this state.
        queryClient.invalidateQueries({
          queryKey: relationshipKey(viewer, targetAddress, config?.contract_address),
          refetchType: 'none',
        });
      } catch (txError) {
        handleError(txError, payload);
      } finally {
        setPendingAction(null);
      }
    },
    [
      sdk, isActiveAccount, applyOptimistic, config, handleError, isSelf,
      queryClient, targetAddress, viewer,
      notifySubmitted, notifyConfirmed,
    ],
  );

  return {
    config,
    configLoading: configQuery.isLoading,
    relationship,
    relationshipLoading: relationshipQuery.isLoading,
    viewer,
    isSelf,
    isFollowing,
    hasBlocked,
    blockedByThem: !!relationship?.b_blocked_a,
    isReady: !!config?.contract_address && !!viewer && !!targetAddress && !isSelf
      && !relationshipQuery.isError,
    pendingAction,
    error,
    clearError: () => setScopedError(null),
    follow: () => runAction('follow'),
    unfollow: () => runAction('unfollow'),
    block: () => runAction('block'),
    unblock: () => runAction('unblock'),
  };
}
