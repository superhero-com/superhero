import { Link2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { shortNpub } from '@/features/chat/identity/recovery-file';
import { useChatIdentity } from './useChatIdentity';

/** Which chat account a wallet is linked to. */
const ChatIdentityLine = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const identity = useChatIdentity(address);
  if (identity.state !== 'known') {
    return (
      <span className="account-chat" data-state={identity.state}>
        <Link2 size={14} aria-hidden="true" />
        {t(`accounts.${identity.state}`)}
      </span>
    );
  }
  const npub = shortNpub(identity.npub);
  return (
    <span className="account-chat">
      <Link2 size={14} aria-hidden="true" />
      <span>
        <span>{identity.note === 'unfinished' ? npub : t('accounts.chatLinked', { npub })}</span>
        {identity.note && <span>{t(`accounts.note.${identity.note}`)}</span>}
      </span>
    </span>
  );
};

export default ChatIdentityLine;
