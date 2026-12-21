import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type Dispatch, type SetStateAction,
} from 'react';
import { isTransactionMined } from '@/utils/apiRead';

// ─── Payload types (web equivalent of mobile's SignPayload) ─────────────────

export const TxPayloadType = {
  BuyToken: 'buy_token',
  SellToken: 'sell_token',
  ApproveAllowance: 'approve_allowance',
  CreateToken: 'create_token',
  CreatePost: 'create_post',
  CreateComment: 'create_comment',
  ClaimChainName: 'claim_chain_name',
  SwapToken: 'swap_token',
  WrapToken: 'wrap_ae',
  UnwrapToken: 'unwrap_wae',
  AddLiquidity: 'add_liquidity',
  RemoveLiquidity: 'remove_liquidity',
  UpdateProfile: 'update_profile',
  LinkX: 'link_x',
  UnlinkX: 'unlink_x',
  SocialGraph: 'social_graph',
  ShortsAction: 'shorts_action',
  TimelineLike: 'timeline_like',
  Tip: 'tip',
} as const;

export type TxPayload =
  | { type: typeof TxPayloadType.Tip; id: string; account: string }
  | { type: typeof TxPayloadType.TimelineLike; id: string; account: string; like: boolean }
  | {
    type: typeof TxPayloadType.ShortsAction;
    id: string;
    pendingTitle: string;
    pendingMessage: string;
    confirmedTitle: string;
    wallet: boolean;
  }
  | {
    type: typeof TxPayloadType.BuyToken | typeof TxPayloadType.SellToken;
    tokenName: string;
    tokenSymbol: string;
    saleAddress: string;
    settled?: { ae: string; tokens: string };
  }
  | {
    type: typeof TxPayloadType.ApproveAllowance;
    tokenName: string;
    tokenSymbol: string;
    amount: string;
    stepNumber: number;
    totalSteps: number;
    showApprovedAmount?: boolean;
    sellCancelled?: boolean;
  }
  // `startedAt`: when the creation was broadcast, for the pending card; the
  // token is live once the backend has it, which can take minutes.
  | { type: typeof TxPayloadType.CreateToken; tokenName: string; startedAt?: number }
  | { type: typeof TxPayloadType.CreatePost; content: string }
  | { type: typeof TxPayloadType.CreateComment; postId: string }
  | { type: typeof TxPayloadType.ClaimChainName; name: string; step?: 'wallet' | 'queued' | 'preclaim' | 'claim' | 'update' | 'transfer' }
  | {
    type: typeof TxPayloadType.SwapToken;
    tokenInSymbol: string;
    tokenOutSymbol: string;
    amountIn: string;
    amountOut: string;
  }
  | { type: typeof TxPayloadType.WrapToken; amount: string }
  | { type: typeof TxPayloadType.UnwrapToken; amount: string }
  | {
    type: typeof TxPayloadType.AddLiquidity;
    tokenASymbol: string;
    tokenBSymbol: string;
    amountA: string;
    amountB: string;
    lpTokensEstimate?: string;
  }
  | {
    type: typeof TxPayloadType.RemoveLiquidity;
    tokenASymbol: string;
    tokenBSymbol: string;
    liquidityPct: string;
    lpAmount: string;
  }
  | { type: typeof TxPayloadType.SocialGraph; action: 'follow' | 'unfollow' | 'block' | 'unblock'; targetAddress: string }
  | { type: typeof TxPayloadType.UpdateProfile; fields: Array<'bio' | 'website' | 'chain_name' | 'avatar' | 'cover'> }
  // No handle carried: the claim's `value` may be the X user id rather than the
  // username, and "@1234567890" in a toast is worse than no handle at all.
  // `startedAt` is when the change was broadcast: the wait is minutes, not
  // seconds, so the pending banner shows how far along it is.
  | { type: typeof TxPayloadType.LinkX; startedAt?: number }
  | { type: typeof TxPayloadType.UnlinkX; startedAt?: number };

// ─── Notification state machine ─────────────────────────────────────────────

export type NotificationState =
  | { status: 'idle' }
  | { status: 'submitted'; payload: TxPayload }
  | { status: 'pending'; payload: TxPayload; txHash: string }
  | { status: 'confirmed'; payload: TxPayload }
  | { status: 'error'; message: string; payload?: TxPayload };

export type PendingTxOptions = {
  /**
   * Runs once, when the poll sees the transaction mined. The notification
   * provider is app-level, so this fires even after the caller's page has
   * unmounted — which is the point: a flow that navigates away while the chain
   * catches up can still refresh the data it changed. Not called if a newer
   * notification supersedes this one before it confirms.
   */
  onConfirmed?: () => void;
};

export type NotificationOperation = Readonly<{
  id: string;
  networkId: string;
  account: string;
  saleAddress: string;
  step: string;
  hash?: string;
}>;

function sameOperation(current: NotificationOperation | undefined, next: NotificationOperation) {
  return current?.id === next.id && current.networkId === next.networkId
    && current.account === next.account && current.saleAddress === next.saleAddress;
}

type TransactionNotificationContextValue = {
  notificationState: NotificationState;
  notificationHost: HTMLElement | null;
  setNotificationHost: Dispatch<SetStateAction<HTMLElement | null>>;
  beginNotificationOperation: (operation: NotificationOperation, payload: TxPayload) => void;
  notifySubmitted: (payload: TxPayload, operation?: NotificationOperation) => void;
  notifyPending: (payload: TxPayload, operation?: NotificationOperation) => void;
  notifyPendingTx: (payload: TxPayload, txHash: string, options?: PendingTxOptions) => void;
  notifyConfirmed: (payload: TxPayload, operation?: NotificationOperation) => void;
  notifyError: (message: string, payload?: TxPayload, operation?: NotificationOperation) => void;
  dismissNotification: () => void;
  dismissNotificationOperation: (operation: NotificationOperation) => void;
  dismissInactiveNotificationOperation: (networkId: string, account?: string) => void;
};

const TransactionNotificationContext = createContext<
  TransactionNotificationContextValue | null>(null);

const AUTO_DISMISS_MS = 6_000;
const ERROR_DISMISS_MS = 5_000;
const POLL_INTERVAL_MS = 5_000;

export const TransactionNotificationProvider: React.FC<{
  children: React.ReactNode
}> = ({ children }) => {
  const [notificationHost, setNotificationHost] = useState<HTMLElement | null>(null);
  const [notificationState, setNotificationState] = useState<NotificationState>({ status: 'idle' });
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  // Incremented every time an active poll is cancelled. Each tryConfirm closure captures
  // the generation at creation and discards its result if the value has since changed,
  // preventing a stale in-flight fetch from overwriting newer notification state.
  const pollGeneration = useRef(0);

  const owner = useRef<NotificationOperation | undefined>(undefined);
  const ownerVisible = useRef(false);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimer.current) {
      clearTimeout(dismissTimer.current);
      dismissTimer.current = null;
    }
  }, []);

  const clearPollInterval = useCallback(() => {
    pollGeneration.current += 1;
    if (pollInterval.current) {
      clearInterval(pollInterval.current);
      pollInterval.current = null;
    }
  }, []);

  useEffect(() => () => {
    clearPollInterval();
    clearDismissTimer();
  }, [clearDismissTimer, clearPollInterval]);

  const showNotification = useCallback((
    state: NotificationState,
    operation?: NotificationOperation,
  ) => {
    clearDismissTimer();
    clearPollInterval();
    owner.current = operation;
    ownerVisible.current = Boolean(operation);
    setNotificationState(state);
  }, [clearDismissTimer, clearPollInterval]);

  const dismissNotification = useCallback(() => {
    showNotification({ status: 'idle' });
  }, [showNotification]);

  const matchesNotification = useCallback((operation: NotificationOperation) => {
    const { current } = owner;
    return ownerVisible.current && current && sameOperation(current, operation)
      && current.step === operation.step && current.hash === operation.hash;
  }, []);

  const dismissNotificationOperation = useCallback((operation: NotificationOperation) => {
    if (matchesNotification(operation)) dismissNotification();
  }, [dismissNotification, matchesNotification]);

  const dismissInactiveNotificationOperation = useCallback((
    networkId: string,
    account?: string,
  ) => {
    const { current } = owner;
    if (current && (current.networkId !== networkId || current.account !== account)) {
      dismissNotification();
    }
  }, [dismissNotification]);

  const scheduleAutoDismiss = useCallback((ms: number) => {
    clearDismissTimer();
    dismissTimer.current = setTimeout(() => {
      // A sell can advance from its approved step after the banner times out.
      ownerVisible.current = false;
      setNotificationState({ status: 'idle' });
    }, ms);
  }, [clearDismissTimer]);

  const beginNotificationOperation = useCallback((
    operation: NotificationOperation,
    payload: TxPayload,
  ) => {
    showNotification({ status: 'submitted', payload }, operation);
  }, [showNotification]);

  const notifySubmitted = useCallback((payload: TxPayload, operation?: NotificationOperation) => {
    if (operation && !sameOperation(owner.current, operation)) return;
    showNotification({ status: 'submitted', payload }, operation);
  }, [showNotification]);

  const notifyPending = useCallback((payload: TxPayload, operation?: NotificationOperation) => {
    const { current } = owner;
    if (operation && (!ownerVisible.current || !current || !sameOperation(current, operation)
      || current.step !== operation.step
      || (current.hash && current.hash !== operation.hash))) return;
    showNotification({ status: 'pending', payload, txHash: operation?.hash ?? '' }, operation);
  }, [showNotification]);

  const notifyConfirmed = useCallback((payload: TxPayload, operation?: NotificationOperation) => {
    if (operation && !matchesNotification(operation)) return;
    showNotification({ status: 'confirmed', payload }, operation);
    scheduleAutoDismiss(AUTO_DISMISS_MS);
  }, [matchesNotification, scheduleAutoDismiss, showNotification]);

  const notifyPendingTx = useCallback(
    (payload: TxPayload, txHash: string, options?: PendingTxOptions) => {
      showNotification({ status: 'pending', payload, txHash });
      // Capture the generation after clearing so this poll cycle has a unique token.
      const gen = pollGeneration.current;

      const tryConfirm = async () => {
        const mined = await isTransactionMined(txHash);
        // Discard the result if a newer notification superseded this poll cycle.
        if (gen !== pollGeneration.current) return;
        if (mined) {
          notifyConfirmed(payload);
          // A throwing callback must not strand the banner.
          try {
            options?.onConfirmed?.();
          } catch (err) {
            // eslint-disable-next-line no-console
            console.error('[tx-notification] onConfirmed callback failed', err);
          }
        }
      };

      tryConfirm();
      pollInterval.current = setInterval(tryConfirm, POLL_INTERVAL_MS);
    },
    [notifyConfirmed, showNotification],
  );

  const notifyError = useCallback((
    message: string,
    payload?: TxPayload,
    operation?: NotificationOperation,
  ) => {
    if (operation && !matchesNotification(operation)) return;
    showNotification({ status: 'error', message, ...(payload ? { payload } : {}) }, operation);
    scheduleAutoDismiss(ERROR_DISMISS_MS);
  }, [matchesNotification, scheduleAutoDismiss, showNotification]);

  const contextValue = useMemo(() => ({
    notificationState,
    notificationHost,
    setNotificationHost,
    beginNotificationOperation,
    notifySubmitted,
    notifyPending,
    notifyPendingTx,
    notifyConfirmed,
    notifyError,
    dismissNotification,
    dismissNotificationOperation,
    dismissInactiveNotificationOperation,
  }), [
    notificationState,
    notificationHost,
    setNotificationHost,
    beginNotificationOperation,
    notifySubmitted,
    notifyPending,
    notifyPendingTx,
    notifyConfirmed,
    notifyError,
    dismissNotification,
    dismissNotificationOperation,
    dismissInactiveNotificationOperation,
  ]);

  return (
    <TransactionNotificationContext.Provider value={contextValue}>
      {children}
    </TransactionNotificationContext.Provider>
  );
};

export function useTransactionNotification() {
  const ctx = useContext(TransactionNotificationContext);
  if (!ctx) {
    throw new Error('useTransactionNotification must be used within TransactionNotificationProvider');
  }
  return ctx;
}

// Dialogs can host the same banner above their native top layer. Outside the
// app provider (e.g. isolated dialog previews) no host registration is needed.
export function useTransactionNotificationHost() {
  return useContext(TransactionNotificationContext)?.setNotificationHost;
}
