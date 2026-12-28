import { useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import Spinner from '@/components/Spinner';
import { chatSetupStepAtom } from '@/features/nostr-link/state';
import { shortNpub } from '../identity/recovery-file';
import type { useChatSetup } from '../hooks/useChatSetup';

/** Turn on once the mobile app can save a chat recovery file. */
const MOBILE_APP_EXPORTS_CHAT = false;

/** Takes the place of "Unlock chat" until this wallet has a chat key here. */
export const ChatSetupCard = ({ setup }: { setup: ReturnType<typeof useChatSetup> }) => {
  const { t } = useTranslation('common');
  const openSetup = useSetAtom(chatSetupStepAtom);

  if (setup.state === 'ready') return null;
  if (setup.state === 'checking') {
    return (
      <div className="chat-setup" role="status">
        <Spinner className="h-4 w-4" />
        <p>{t('chatKey.checking')}</p>
      </div>
    );
  }
  if (setup.state === 'failed') {
    return (
      <div className="chat-setup" role="alert">
        <p>{t('chatKey.checkFailed')}</p>
        <button type="button" className="chat-action" onClick={setup.retry}>{t('chatKey.retry')}</button>
      </div>
    );
  }
  if (setup.state === 'link') {
    return (
      <section className="chat-setup">
        <h2>{t('chatKey.finish')}</h2>
        <p>{t('chatKey.notLinked')}</p>
        <bdi className="chat-setup-key">{shortNpub(setup.npub)}</bdi>
        <button type="button" className="chat-action" onClick={() => openSetup('link')}>{t('chatKey.linkWallet')}</button>
      </section>
    );
  }
  if (setup.state === 'import') {
    return (
      <section className="chat-setup">
        <h2>{t('chatKey.importTitle')}</h2>
        <p>{t('chatKey.hasAccount')}</p>
        <bdi className="chat-setup-key">{shortNpub(setup.npub)}</bdi>
        {MOBILE_APP_EXPORTS_CHAT && <p>{t('chatKey.fromApp')}</p>}
        <button type="button" className="chat-action" onClick={() => openSetup('import')}>{t('chatKey.importKey')}</button>
      </section>
    );
  }
  return (
    <section className="chat-setup">
      <h2>{t('chatKey.setUp')}</h2>
      <p>{t('chatKey.reason')}</p>
      <button type="button" className="chat-action" onClick={() => openSetup('create')}>{t('chatKey.create')}</button>
      <button type="button" className="chat-setup-second" onClick={() => openSetup('import')}>{t('chatKey.import')}</button>
      {MOBILE_APP_EXPORTS_CHAT && <p>{t('chatKey.fromApp')}</p>}
    </section>
  );
};
