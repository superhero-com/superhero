/**
 * A single token-gated room (ported from the app's
 * `app/(shared)/chat/group/[groupId]/index.tsx`). The message list is built from
 * the repo's own primitives — GiftedChat has no web equivalent, and no RN shim
 * is added.
 *
 * Access is resolved default-DENY from the eligible-rooms list
 * (`room?.readable ?? false`); while the list is loading the banner shows a
 * neutral "Checking access…" state, never "not eligible". The composer is gated
 * on `useEnablePosting`'s banner (link / provisioning / holder / not-eligible),
 * and — once eligible — on the local room session being unlocked to sign.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Info, Loader2,
} from 'lucide-react';

import { useAccount } from '@/hooks';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { Tag } from '@/components/layout/app-header/InkIcons';
import Spinner from '@/components/Spinner';
import { Button } from '@/components/ui/button';
import { useRequestNostrLinkPrompt } from '@/features/nostr-link';
import { useChatCommunity } from '../components/RoomDirectory';
import { MessageComposer } from '../components/MessageComposer';
import { useChatSetup } from '../hooks/useChatSetup';
import { useGatedRoomSummary } from '../hooks/useGatedRooms';
import { useGatedRoom } from '../hooks/useGatedRoom';
import { useEnablePosting } from '../hooks/useEnablePosting';
import { useRoomSession } from '../hooks/useRoomSession';
import { ChatSetupCard } from '../components/ChatSetupCard';
import { MessageBubble } from '../components/MessageBubble';
import { PostingBannerCard } from '../components/PostingBannerCard';

const RoomView = ({ communityAddress }: { communityAddress?: string }) => {
  const { t } = useTranslation('common');
  const params = useParams();
  const saleAddress = communityAddress || params.saleAddress || '';
  const Title = communityAddress ? 'h2' : 'h1';
  // The containing view hosts the link dialog.
  useRequestNostrLinkPrompt();

  const { activeAccount } = useAccount();
  const { data: token } = useChatCommunity(saleAddress);
  const {
    room, isLoading: roomsLoading, error: accessError, isFetching, refetch,
  } = useGatedRoomSummary(saleAddress);
  // Default-DENY: unknown until the list resolves.
  const symbol = room?.symbol || token?.symbol || token?.name;
  const communityUrl = `/trends/tokens/${encodeURIComponent(saleAddress)}`;
  const music = symbol === 'MUSIC';
  const readable = room?.readable ?? false;
  const isPrivate = room?.is_private ?? false;

  const {
    messages,
    sendMessage,
    access,
    canPost,
    needsUnlock,
    isReady,
    error: roomError,
    unavailable,
    checkingRelay,
    retry,
    loadEarlier,
    hasEarlier,
    isLoadingEarlier,
  } = useGatedRoom(saleAddress, { isPrivate, readable });

  const { banner, requestLink, refresh } = useEnablePosting({
    room,
    access,
    canPost,
    symbolLabel: symbol,
    decimals: token?.decimals,
    roomsLoading,
  });

  const session = useRoomSession();
  const setup = useChatSetup();
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Stick to the bottom as messages arrive.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const onSend = async () => {
    const submittedDraft = draft;
    const text = draft.trim();
    if (!text || isSending || !isReady) return;
    setIsSending(true);
    setSendError(null);
    try {
      await sendMessage(text);
      setDraft((current) => (current === submittedDraft ? '' : current));
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Message failed to send.');
    } finally {
      setIsSending(false);
    }
  };

  const title = symbol ? `#${symbol}` : 'Community room';

  const renderComposer = () => {
    if (!activeAccount) {
      return (
        <div className="chat-access">
          <p>Connect your wallet to check if you hold enough tokens to join.</p>
          <ConnectWalletButton />
        </div>
      );
    }
    if (accessError && !room) {
      return (
        <div className="chat-access" role="alert">
          <p>Couldn’t check your membership.</p>
          <button type="button" className="chat-action" disabled={isFetching} onClick={() => refetch()}>Try again</button>
        </div>
      );
    }
    if (banner?.action === 'token') {
      return (
        <div className="chat-access">
          <p>{symbol ? banner.text : 'You need the community token to post here.'}</p>
          <Link to={communityUrl} className="chat-action">View token</Link>
          <button type="button" disabled={isFetching} onClick={refresh}>{isFetching ? 'Checking…' : 'Check again'}</button>
        </div>
      );
    }
    // Everyone who may post needs a chat key first; the panel is the one place that asks for it.
    if ((banner?.action === 'link' || !banner) && !session.isUnlocked && setup.state !== 'ready') {
      return <ChatSetupCard setup={setup} />;
    }
    if (banner?.action === 'link' && setup.external) {
      return (
        <div className="chat-access">
          <p>{t('chatKey.joining')}</p>
          <button type="button" disabled={isFetching} onClick={refresh}>{t('chatKey.retry')}</button>
        </div>
      );
    }
    if (banner) {
      return (
        <PostingBannerCard
          banner={banner}
          onLink={requestLink}
          onCheckAgain={roomsLoading ? undefined : refresh}
        />
      );
    }
    if (needsUnlock) {
      return (
        <div className="chat-access">
          <p className="text-sm text-foreground">
            Unlock chat to post in this room.
          </p>
          {session.error && (
            <p className="text-xs text-error">{session.error.message}</p>
          )}
          <Button
            className="chat-action"
            size="sm"
            onClick={() => {
              session.unlock();
            }}
            disabled={session.isUnlocking || !session.canUnlock}
          >
            {session.isUnlocking ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                Unlocking…
              </>
            ) : (
              'Unlock chat'
            )}
          </Button>
        </div>
      );
    }
    return (
      <MessageComposer
        value={draft}
        onChange={setDraft}
        onSend={onSend}
        disabled={!draft.trim() || !isReady || isSending}
        isSending={isSending}
        placeholder={`Message ${title}`}
      />
    );
  };

  return (
    <div className="chat-conversation">
      <header className="chat-thread-header">
        <Link
          to={communityAddress ? `/chat/${saleAddress}` : '/chat'}
          className="chat-header-button chat-back"
          aria-label={communityAddress ? 'Open full chat' : 'Back to communities'}
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="chat-room-avatar" aria-hidden><Tag /></div>
        <div className="min-w-0 flex-1">
          <Title className="truncate text-base font-semibold text-foreground">{title}</Title>
          <p className="text-xs text-muted-foreground">
            <Link className="chat-community-link" to={communityUrl}>
              {isPrivate ? 'Private room · ' : ''}
              View community ↗
            </Link>
          </p>
        </div>
        <Link
          to={`/chat/${saleAddress}/info`}
          className="chat-header-button"
          aria-label="Room info"
        >
          <Info className="h-5 w-5" />
        </Link>
      </header>

      <div
        ref={listRef}
        className="chat-message-list"
        aria-label="Community messages"
        role="log"
      >
        {unavailable && (
          <div className="chat-thread-intro chat-room-offline" role="status">
            <img src={music ? '/manifesto/chat.webp' : '/manifesto/signal.webp'} alt="" />
            <span className="chat-offline">Room offline</span>
            <h2>{music ? 'What’s on repeat?' : title}</h2>
            <p>
              Live chat is unavailable. You can still
              {' '}
              {music ? 'share a track in the public #MUSIC feed.' : 'read and share public posts.'}
            </p>
            <div className="chat-offline-actions">
              <Link to={communityUrl} className="chat-action">See public posts</Link>
              <button type="button" disabled={checkingRelay} onClick={retry}>
                {checkingRelay ? 'Checking…' : 'Try again'}
              </button>
            </div>
            <details>
              <summary>How to join when chat is back</summary>
              <p>
                Connect your wallet with
                {' '}
                {symbol ? `#${symbol}` : 'the community token'}
                . Meet the room’s minimum balance, then set up and unlock chat.
              </p>
            </details>
          </div>
        )}
        {!unavailable && !messages.length && (
          <div className="chat-thread-intro">
            <img src={music ? '/manifesto/chat.webp' : '/manifesto/signal.webp'} alt="" />
            <h2>{music ? 'What’s on repeat?' : title}</h2>
            <p>{music ? 'Share a track, trade gig tips or find a bandmate.' : 'Meet other holders and make plans together.'}</p>
            {isReady && !roomError && <small>No messages yet.</small>}
            {music && canPost && isReady && !needsUnlock && !draft && (
              <button
                type="button"
                className="chat-starter"
                onClick={() => setDraft('What’s everyone listening to today?')}
              >
                Try a conversation starter
              </button>
            )}
          </div>
        )}
        {!unavailable && roomError && (
          <div role="alert" className="py-8 text-center text-sm text-muted-foreground">
            <p>{roomError.message}</p>
            <Button variant="outline" size="sm" onClick={retry} className="mt-3">
              Retry connection
            </Button>
          </div>
        )}
        {!isReady && !roomError && !needsUnlock && !(isPrivate && !session.isUnlocked) && (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Spinner className="h-4 w-4" />
            Connecting…
          </div>
        )}
        {isReady && hasEarlier && messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              loadEarlier();
            }}
            disabled={isLoadingEarlier}
            className="mx-auto mb-2 text-xs text-primary disabled:opacity-50"
          >
            {isLoadingEarlier ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} />
        ))}
      </div>

      {!unavailable && (
        <div className="chat-composer-area">
          {renderComposer()}
          {sendError && <p className="mt-2 text-xs text-error">{sendError}</p>}
        </div>
      )}
    </div>
  );
};

export default RoomView;
