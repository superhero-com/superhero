import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bubble } from '@/components/layout/app-header/InkIcons';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { PwaInstallGuide } from '@/components/PwaInstallGuide';
import { useAeSdk } from '@/hooks/useAeSdk';
import { isStandalone, isMobileDevice } from '@/utils/displayMode';
import { NostrLinkGate } from '@/features/nostr-link';
import { isChatRelayConfigured } from '@/features/chat/core/relay-config';
import RoomView from '@/features/chat/views/RoomView';
import '@/features/chat/chat-layout.scss';

interface Props {
  saleAddress: string;
  tag: string;
  onPost: () => void;
}

const CommunityChat = ({ saleAddress, tag, onPost }: Props) => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const [guide, setGuide] = useState(false);
  const configured = isChatRelayConfigured();
  const install = isMobileDevice() && !isStandalone();

  if (configured && activeAccount && !install) {
    return (
      <div className="chat-shell community-room">
        <RoomView
          communityAddress={saleAddress}
          key={JSON.stringify([saleAddress, activeAccount])}
        />
        <NostrLinkGate />
      </div>
    );
  }

  let notice = 'community.connect';
  if (install) notice = 'community.install';
  if (!configured) notice = 'community.offline';
  return (
    <section className="community-chat">
      <h2>
        <Bubble aria-hidden="true" />
        {t('community.room', { tag })}
      </h2>
      <p>{t(notice)}</p>
      {!configured && (
        <button type="button" onClick={onPost} className="community-action">{t('community.publicPost')}</button>
      )}
      {configured && install && (
        <>
          <button type="button" onClick={() => setGuide(true)} className="community-action">{t('community.getApp')}</button>
          <PwaInstallGuide trigger="chat" open={guide} onOpenChange={setGuide} />
        </>
      )}
      {configured && !install && <ConnectWalletButton />}
    </section>
  );
};
export default CommunityChat;
