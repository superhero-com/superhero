import { Suspense, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { NostrLinkGate } from '@/features/nostr-link';
import { useAccount } from '@/hooks';
import Spinner from '@/components/Spinner';
import { ChatSidebar } from '../components/ChatSidebar';
import { StartNewChatDialog } from '../components/StartNewChatDialog';
import { isChatRelayConfigured } from '../core/relay-config';
import ChatUnavailableNotice from '../components/ChatUnavailableNotice';
import '../chat-layout.scss';

export interface Recipient { pubkey: string; label: string; seed: string }
export interface ChatLayoutContext {
  startChat: () => void;
  selectRecipient: (recipient: Recipient) => void;
  recipient?: Recipient;
}

const ChatLayout = () => {
  const { pathname, search } = useLocation();
  const { activeAccount } = useAccount();
  const [recipient, selectRecipient] = useState<Recipient>();
  const [startOpen, setStartOpen] = useState(false);
  const startChat = () => setStartOpen(true);
  const isInbox = /^\/chat\/?$/.test(pathname);

  const discovery = isInbox && (!activeAccount || new URLSearchParams(search).has('discover'));
  const showSidebar = !!activeAccount || !isInbox;

  if (!isChatRelayConfigured()) return <ChatUnavailableNotice />;

  return (
    <div className={`chat-shell ${isInbox && !discovery ? 'chat-shell--inbox' : 'chat-shell--detail'}${showSidebar ? '' : ' chat-shell--guest'}`}>
      {showSidebar && (
        <ChatSidebar key={activeAccount} isInbox={isInbox} onStartChat={startChat} />
      )}
      <main className="chat-detail" aria-label="Messenger">
        <Suspense fallback={<div className="chat-pane-loading"><Spinner /></div>}>
          {/* A new recipient gets its own draft and send state; the sidebar stays mounted. */}
          <Outlet
            key={JSON.stringify([pathname, activeAccount])}
            context={{ startChat, recipient, selectRecipient } satisfies ChatLayoutContext}
          />
        </Suspense>
      </main>
      <StartNewChatDialog open={startOpen} onOpenChange={setStartOpen} onSelect={selectRecipient} />
      <NostrLinkGate />
    </div>
  );
};

export default ChatLayout;
