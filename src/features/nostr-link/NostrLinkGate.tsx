import { lazy, Suspense, useEffect } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { useStoredChatKey } from '@/features/chat/hooks/useStoredChatKey';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { useAeSdk } from '@/hooks/useAeSdk';
import { toNpub } from './chat-setup';
import { ChatPasswordDialog } from './ChatPasswordDialog';
import { EnableChatDialog } from './EnableChatDialog';
import {
  chatSetupForAtom, chatSetupStepAtom, nostrLinkAtom, nostrLinkStatusAtom,
} from './state';
import { clearDismissal } from './storage';
import { useNostrLinkCheck } from './useNostrLinkCheck';

const ChatSetupDialog = lazy(() => import('./ChatSetupDialog'));

/**
 * Mounts with the chat screens. Checks whether the active account has a linked chat key, and holds
 * the one dialog that can link it: "Enable Chat" for a wallet on this device, chat setup for the
 * others.
 */
export const NostrLinkGate = () => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const {
    status, linkNostr, dismiss, retry,
  } = useNostrLinkCheck();
  const [step, setStep] = useAtom(chatSetupStepAtom);
  const link = useAtomValue(nostrLinkAtom);
  const external = !!activeAccount && indexForAddress(activeAccount) === null;
  const { key } = useStoredChatKey(external ? activeAccount : undefined);
  const linkedNpub = link?.address === activeAccount && link?.npub ? toNpub(link.npub) : null;

  // Setup belongs to one account.
  useEffect(() => () => setStep(null), [activeAccount, setStep]);

  const [wanted, setWanted] = useAtom(chatSetupForAtom);
  const setStatus = useSetAtom(nostrLinkStatusAtom);
  useEffect(() => {
    if (!wanted || wanted !== activeAccount) return;
    setWanted(null);
    if (external) {
      setStep('create');
      return;
    }
    clearDismissal(activeAccount);
    setStatus('prompt');
  }, [wanted, activeAccount, external, setWanted, setStep, setStatus]);

  return (
    <>
      {/* Without a key here, the setup panel says it instead. */}
      {status === 'check-error' && (!external || key) && (
        <div role="alert" className="fixed bottom-24 left-1/2 z-50 w-[min(90vw,28rem)] -translate-x-1/2 rounded-xl border bg-background p-4 text-sm shadow-lg">
          {t('chatKey.checkFailed')}
          <button type="button" className="ms-2 font-semibold text-primary underline" onClick={retry}>
            {t('chatKey.retry')}
          </button>
        </div>
      )}
      {!external && <EnableChatDialog status={status} onEnable={linkNostr} onDismiss={dismiss} />}
      <ChatPasswordDialog address={activeAccount} />
      {external && step && (
        <Suspense fallback={null}>
          <ChatSetupDialog
            key={activeAccount}
            address={activeAccount}
            step={step}
            stored={key ?? null}
            linkedNpub={linkedNpub}
            onStep={setStep}
            onClose={() => setStep(null)}
          />
        </Suspense>
      )}
    </>
  );
};
