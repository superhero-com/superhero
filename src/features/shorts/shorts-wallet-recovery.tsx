import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useTransactionNotification, TxPayloadType, type NotificationState,
} from '@/features/transaction-notification';
import type { useShortsWalletTransactions } from './use-shorts-wallet-transactions';
import { showText, type ShortsText } from './shorts-text';
import { walletExecution } from './shorts-wallet-journal';

const ownsNotification = (state: NotificationState, id: string) => (
  state.status !== 'idle' && state.payload?.type === TxPayloadType.ShortsAction && state.payload.id === id
);

export const ShortsWalletRecovery = ({
  recovery, message = '', messageTone = 'info', scope = '',
}: {
  recovery: ReturnType<typeof useShortsWalletTransactions>;
  message?: ShortsText;
  messageTone?: 'info' | 'success' | 'error';
  scope?: string;
}) => {
  const { t, i18n: { language } } = useTranslation('shorts');
  const {
    notificationState, notifySubmitted, notifyPending, notifyConfirmed, notifyError,
    dismissNotification,
  } = useTransactionNotification();
  const currentNotification = useRef(notificationState);
  currentNotification.current = notificationState;
  const announced = useRef({ wallet: '', message: '', language: '' });
  const owned = useRef<{ id: string; source: 'wallet' | 'message' } | undefined>(undefined);
  const { action, observation, error } = recovery;
  const kind = action?.method.replace('paid_', '') ?? 'other';
  const label = t(`wallet.actions.${kind}`);
  const confirmedTitle = t(`wallet.confirmed.${kind}`);
  const walletId = action && JSON.stringify(['shorts-wallet', action.api, action.network, action.address, action.contract, action.id]);
  const id = recovery.notificationActive === false ? undefined
    : walletId || (error ? JSON.stringify(['shorts-wallet-error', scope, error]) : undefined);
  const walletScope = scope
    || JSON.stringify([action?.api, action?.network, action?.address, action?.contract]);
  let outcome = '';
  if (observation?.neverSubmitted) outcome = 'notSent';
  else if (observation?.sponsorshipExpired) outcome = 'expired';
  else if (walletExecution(observation) === 'failure') outcome = 'failed';
  const failure = error ? showText(error) : outcome && t(`wallet.${outcome}`, { action: label });
  let status: 'submitted' | 'pending' | 'confirmed' | 'error' = 'pending';
  if (failure) status = 'error';
  else if (!action?.tx) status = 'submitted';
  else if (walletExecution(observation) === 'success') status = 'confirmed';
  // No shown text in these keys: a language change must not replay a dismissed outcome.
  const walletKey = id ? JSON.stringify([id, status, error || outcome]) : '';
  const messageKey = message ? JSON.stringify(['shorts-action', walletScope, message, messageTone]) : '';
  const messageShown = showText(message);

  useEffect(() => () => {
    if (owned.current && ownsNotification(currentNotification.current, owned.current.id)) {
      dismissNotification();
    }
    announced.current = { wallet: '', message: '', language: '' };
    owned.current = undefined;
  }, [walletScope, dismissNotification]);

  useEffect(() => {
    const messageChanged = messageKey !== announced.current.message;
    const walletChanged = walletKey !== announced.current.wallet;
    const languageChanged = language !== announced.current.language;
    const visible = owned.current && ownsNotification(notificationState, owned.current.id)
      ? owned.current
      : undefined;
    let source: 'message' | 'wallet' = messageChanged && messageKey ? 'message' : 'wallet';
    if (!(messageChanged && messageKey) && !(walletChanged && walletKey)) {
      announced.current = { message: messageKey, wallet: walletKey, language };
      if (!visible) return;
      source = visible.source;
      // Clearing a message/action removes only feedback that it still owns.
      if (!(source === 'message' ? messageKey : walletKey)) { dismissNotification(); return; }
      if (!languageChanged) return;
    }
    // Leave a newer unrelated app notification alone. Dismissal does not replay
    // an unchanged outcome, and new wallet outcomes can replace old Studio copy.
    if (notificationState.status !== 'idle' && !visible) return;
    announced.current = { message: messageKey, wallet: walletKey, language };
    const nextId = source === 'message' ? messageKey : id;
    owned.current = { id: nextId!, source };
    const isMessage = source === 'message';
    const nextStatus = isMessage ? { info: 'pending', success: 'confirmed', error: 'error' }[messageTone] : status;
    const payload = {
      type: TxPayloadType.ShortsAction,
      id: nextId!,
      wallet: !isMessage,
      pendingTitle: isMessage ? messageShown : t('wallet.confirmingTitle'),
      pendingMessage: isMessage ? t('wallet.wait') : t('wallet.confirming', { action: label }),
      confirmedTitle: isMessage ? messageShown : confirmedTitle,
    } as const;
    if (nextStatus === 'submitted') notifySubmitted(payload);
    else if (nextStatus === 'confirmed') notifyConfirmed(payload);
    else if (nextStatus === 'error') notifyError(isMessage ? messageShown : failure, payload);
    else notifyPending(payload);
  }, [
    t, language, id, walletKey, messageKey, status, failure, messageShown, messageTone, label,
    confirmedTitle, notificationState, notifySubmitted, notifyPending, notifyConfirmed,
    notifyError, dismissNotification,
  ]);

  return null;
};
