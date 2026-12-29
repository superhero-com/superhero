/**
 * A single DM thread (ported from the app's
 * `app/(shared)/chat/[address]/index.tsx`). The `:address` param is the peer's
 * hex pubkey. Messages come from `useMessages(getDMConversationId(pubkey))`; the
 * composer is gated on the room session being unlocked (option-A custody), so a
 * locked session shows an "Unlock chat" prompt instead of an input — and DM
 * decrypt/sign stops the moment the session locks.
 */
import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { useOutletContext, useParams } from 'react-router-dom';
import { useAtom, useSetAtom } from 'jotai';
import { LockKeyhole, Loader2 } from 'lucide-react';

import { useAccount } from '@/hooks';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { Button } from '@/components/ui/button';
import Identicon from '@/components/Identicon';
import { formatAddress, isAccountAddress } from '@/utils/address';
import type { ChatLayoutContext } from '../layouts/ChatLayout';
import { MessageComposer } from '../components/MessageComposer';

import { contactsAtom } from '../domains/contacts/contacts.state';
import { profilesAtom } from '../domains/profiles/profiles.state';
import { withProfile } from '../domains/profiles/profiles.storage';
import { getDMConversationId, hexToNpub } from '../utils/converters';
import { shortenNpub } from '../utils/formatters';
import { useChat } from '../hooks/useChat';
import { useMessages } from '../hooks/useMessages';
import { useNostrAccounts } from '../hooks/useNostrAccounts';
import { useRoomSession } from '../hooks/useRoomSession';
import { DmThreadHeader } from '../components/DmThreadHeader';
import { DmMessageBubble } from '../components/DmMessageBubble';

const DmThreadView = () => {
  const { address = '' } = useParams();
  const pubkey = address.toLowerCase();
  const { activeAccount } = useAccount();
  const { recipient } = useOutletContext<ChatLayoutContext>();
  const selected = recipient?.pubkey.toLowerCase() === pubkey ? recipient : undefined;

  const { isConnected, error: chatError, profileService } = useChat();
  const [contacts] = useAtom(contactsAtom);
  const [profiles] = useAtom(profilesAtom);
  const setProfiles = useSetAtom(profilesAtom);
  const session = useRoomSession();

  const contact = contacts[pubkey];
  const profile = profiles[pubkey];
  const npub = hexToNpub(pubkey);
  // Resolve the open peer even on a deep link. A relay profile can claim
  // any name or address, so only use wallet links from the account service.
  const { accountFor } = useNostrAccounts(/^[a-f0-9]{64}$/.test(pubkey) ? [pubkey] : []);
  const linked = accountFor(pubkey);
  const pickedAddress = selected && isAccountAddress(selected.seed) ? selected.seed : undefined;
  const wallet = linked?.address || pickedAddress;
  const pickedName = selected?.label.endsWith('.chain') ? selected.label : undefined;
  const chainName = linked ? linked.chain_name ?? undefined : pickedName;
  const name = wallet ? chainName : (profile?.name || contact?.nickname);
  const displayName = name || (wallet ? formatAddress(wallet, 6) : shortenNpub(npub));

  const conversationId = useMemo(() => getDMConversationId(pubkey), [pubkey]);
  const { messages, sendMessage, markAsRead } = useMessages(conversationId);

  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Fetch the peer's profile on open if it isn't cached.
  useEffect(() => {
    if (!profile && profileService && pubkey) {
      profileService.fetchProfile(pubkey)
        .then((fetched) => {
          if (fetched) setProfiles((prev) => withProfile(prev, pubkey, fetched));
        })
        .catch(() => {});
    }
  }, [pubkey, profile, profileService, setProfiles]);

  // Stick to the newest message.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // Mark the latest incoming message read while viewing.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (session.isUnlocked && last && !last.isFromMe) markAsRead(last.id).catch(() => {});
  }, [messages, markAsRead, session.isUnlocked]);

  const onSend = async () => {
    const submittedDraft = draft;
    const text = draft.trim();
    if (!text || isSending || !isConnected) return;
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

  const renderComposer = () => {
    if (!activeAccount) {
      return (
        <div className="chat-access">
          <p>Connect your in-app wallet to send a message. No token needed.</p>
          <ConnectWalletButton />
        </div>
      );
    }
    if (!session.isUnlocked) {
      return (
        <div className="chat-access">
          <p className="text-sm text-foreground">Unlock chat to read and send messages.</p>
          {session.error && <p className="text-xs text-error">{session.error.message}</p>}
          <Button className="chat-action" size="sm" onClick={() => { session.unlock(); }} disabled={session.isUnlocking || !session.canUnlock}>
            {session.isUnlocking ? (
              <>
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                Unlocking…
              </>
            ) : 'Unlock chat'}
          </Button>
        </div>
      );
    }
    return (
      <MessageComposer
        value={draft}
        onChange={setDraft}
        onSend={onSend}
        disabled={!draft.trim() || !isConnected || isSending}
        isSending={isSending}
      />
    );
  };

  return (
    <div className="chat-conversation">
      <DmThreadHeader name={name} npub={npub} wallet={wallet} />

      {!isConnected && session.isUnlocked && (
        <div className="border-b border-border bg-muted/40 px-4 py-2 text-center text-xs text-muted-foreground" title={chatError ?? undefined}>
          {chatError ? 'Can’t reach the chat network. Retrying…' : 'Connecting to the chat network…'}
        </div>
      )}

      <div ref={listRef} className="chat-message-list" aria-label="Direct messages" role="log">
        {(!session.isUnlocked || !messages.length) && (
          <div className="chat-thread-intro">
            <Identicon address={wallet || npub} size={72} />
            <h2 dir="auto">{displayName}</h2>
            <p>Send a direct message to this superhero.</p>
            <small>
              <LockKeyhole size={14} />
              End-to-end encrypted · NIP-04
            </small>
          </div>
        )}
        {session.isUnlocked && messages.map((message) => (
          <DmMessageBubble key={message.id} message={message} />
        ))}
      </div>

      <div className="chat-composer-area">
        {renderComposer()}
        {sendError && <p className="mt-2 text-xs text-error">{sendError}</p>}
      </div>
    </div>
  );
};

export default DmThreadView;
