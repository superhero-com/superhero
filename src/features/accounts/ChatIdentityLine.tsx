import { MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { shortNpub } from '@/features/chat/identity/recovery-file';
import { useChatIdentity } from './useChatIdentity';

/** An account's chat key in one line: which one, and what is worth knowing about it. */
const ChatIdentityLine = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const identity = useChatIdentity(address);
  return (
    <span className="account-chat">
      <MessageCircle size={14} aria-hidden="true" />
      <span className="sr-only">{`${t('accounts.chat')}: `}</span>
      {identity.state === 'known' ? (
        <span>
          <bdi>{shortNpub(identity.npub)}</bdi>
          {identity.note && ` · ${t(`accounts.note.${identity.note}`)}`}
        </span>
      ) : <span>{t(`accounts.${identity.state}`)}</span>}
    </span>
  );
};

export default ChatIdentityLine;
