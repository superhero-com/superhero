import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  ArrowLeft, LockKeyhole, Settings, SquarePen,
} from 'lucide-react';
import { Bubble, People } from '@/components/layout/app-header/InkIcons';
import { useAccount } from '@/hooks';
import { useRoomsConfig } from '../hooks/useRoomsConfig';
import { RoomGuide } from '../components/RoomGuide';
import { FeaturedRoom, RoomDirectory } from '../components/RoomDirectory';
import { RecipientPicker } from '../components/StartNewChatDialog';
import { WebChatSafetyNotice } from '../components/WebChatSafetyNotice';
import type { ChatLayoutContext } from '../layouts/ChatLayout';

const InboxView = () => {
  const { startChat, selectRecipient } = useOutletContext<ChatLayoutContext>();
  const { activeAccount } = useAccount();
  const [direct, setDirect] = useState(false);
  const { relayUrl, isError } = useRoomsConfig();
  return (
    <div className="chat-discovery">
      <header className="chat-masthead">
        {activeAccount && <Link to="/chat" className="chat-mobile-back" aria-label="My chats"><ArrowLeft size={20} /></Link>}
        <h1>{activeAccount ? 'Discover' : 'Chat'}</h1>
        {!activeAccount && (
          <Link to="/chat/settings/relays" className="chat-header-button" aria-label="Relay settings" title="Relay settings">
            <Settings size={19} />
          </Link>
        )}
        <button type="button" onClick={startChat} className="chat-action">
          <SquarePen size={16} aria-hidden />
          New message
        </button>
      </header>
      <FeaturedRoom />
      <div className="chat-modes" role="group" aria-label="Find a conversation">
        <button type="button" aria-pressed={!direct} onClick={() => setDirect(false)}>
          <People aria-hidden />
          Rooms
        </button>
        <button type="button" aria-pressed={direct} onClick={() => setDirect(true)}>
          <Bubble aria-hidden />
          Direct
        </button>
      </div>
      <div className="chat-columns">
        <section className="chat-block" aria-label="Community rooms" data-current={!direct}>
          <div className="chat-room-title">
            <h2>
              <People aria-hidden />
              Community rooms
            </h2>
            <RoomGuide />
          </div>
          <p>
            {isError && !relayUrl ? (
              <>
                <span className="chat-offline">Rooms offline</span>
                {' · '}
                Browse public posts.
              </>
            ) : 'Hold a community’s token to join the chat.'}
          </p>
          <RoomDirectory />
        </section>
        <section className="chat-block chat-people" aria-label="Direct messages" data-current={direct}>
          <h2>
            <Bubble aria-hidden />
            Direct messages
          </h2>
          <p>Message a superhero privately.</p>
          <RecipientPicker onSelect={selectRecipient} />
          <span className="chat-privacy">
            <LockKeyhole size={13} aria-hidden />
            Direct messages are end-to-end encrypted.
          </span>
        </section>
      </div>
      {!activeAccount && (
        <details className="chat-safety">
          <summary>Chat privacy and mobile apps</summary>
          <WebChatSafetyNotice dismissible={false} />
        </details>
      )}
    </div>
  );
};

export default InboxView;
