/**
 * Start-a-chat dialog (ported from the app's `start-new-chat-sheet.tsx`). Accepts
 * an `ak_…` wallet address (resolved to its linked nostr key via
 * `fetchNostrLink`), an `npub1…`, or a 64-char hex pubkey, then navigates to the
 * DM thread. Below the input, "Suggested" lists accounts that have linked a
 * nostr key, filtered by whatever else is typed (`useNostrLinkedAccounts`, which
 * searches names server-side).
 *
 * A name typed out in full and pressing Start therefore has to mean the same as
 * clicking that row: the button is the obvious thing to press after typing, and
 * making it refuse a name the list is already showing reads as the search being
 * broken.
 */
import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, Loader2, MessageCircle, Search, X,
} from 'lucide-react';

import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';

import { fetchNostrLink } from '@/features/nostr-link';
import { formatAddress } from '@/utils/address';

import type { Recipient } from '../layouts/ChatLayout';
import { normalizeNostrId } from '../utils/converters';
import { ContactRow } from './ContactRow';
import { useNostrLinkedAccounts, type NostrLinkedAccount } from '../hooks/useNostrLinkedAccounts';
import { useRecentChats } from '../hooks/useRecentChats';

export interface StartNewChatDialogProps {
  open: boolean;
  onSelect?: (recipient: Recipient) => void;
  onOpenChange: (open: boolean) => void;
}

export const RecipientPicker = ({ close, onSelect }: {
  close?: () => void; onSelect?: (recipient: Recipient) => void;
}) => {
  const navigate = useNavigate();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { record } = useRecentChats();
  const [value, setValue] = useState('');
  const [isResolving, setIsResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = value.trim();
  const looksLikeTarget = /^(ak_|npub1|nsec1)/i.test(search) || /^[0-9a-f]{64}$/i.test(search);
  const { accounts, query } = useNostrLinkedAccounts(
    looksLikeTarget ? '' : search,
    { enabled: !looksLikeTarget, limit: 12 },
  );
  // No results for this term YET. Submitting now would report "no account" for a
  // name whose row is about to appear. Deliberately not `isFetching`: that also
  // covers the background refetch on window focus, which would disable Start
  // while the matching row is on screen.
  const isSearching = !looksLikeTarget && query.isLoading;

  const suggestions = useMemo(
    () => accounts
      .filter((account) => account.nostrAddress)
      .sort((a, b) => Number(!!b.chainName) - Number(!!a.chainName)),
    [accounts],
  );

  // Whole name only. A prefix that happens to match one row today matches a
  // different person once someone else registers a longer name.
  const namedExactly = useMemo(() => {
    const needle = search.toLowerCase();
    return needle
      ? suggestions.filter((a) => a.chainName?.toLowerCase() === needle)
      : [];
  }, [suggestions, search]);

  const openDm = (pubkey: string, seed: string, label: string) => {
    if (!mounted.current) return;
    record({
      kind: 'dm', id: pubkey, seed, label,
    });
    onSelect?.({ pubkey, label, seed });
    close?.();
    setValue('');
    navigate(`/chat/dm/${pubkey}`);
  };

  /** The one path a chosen account opens through, whether picked or typed. */
  const openAccount = (account: NostrLinkedAccount) => {
    try {
      const { pubkey } = normalizeNostrId(account.nostrAddress!);
      openDm(pubkey, account.address, account.chainName || formatAddress(account.address));
    } catch {
      setError('Could not resolve that account’s Nostr key.');
    }
  };

  const resolveAndOpen = async () => {
    if (!search) return;
    if (/^nsec1/i.test(search)) {
      setError('Use a public key here. Never share your secret key.');
      return;
    }
    setError(null);

    if (!looksLikeTarget) {
      if (namedExactly.length === 1) {
        openAccount(namedExactly[0]);
        return;
      }
      if (namedExactly.length > 1) {
        setError('More than one account uses that name — pick the one you meant below.');
        return;
      }
    }

    setIsResolving(true);
    try {
      let pubkey: string;
      if (search.startsWith('ak_')) {
        const linked = await fetchNostrLink(search);
        if (!linked) {
          setError('That account has not linked a Nostr identity yet.');
          return;
        }
        pubkey = normalizeNostrId(linked).pubkey;
      } else {
        pubkey = normalizeNostrId(search).pubkey;
      }
      openDm(pubkey, search, formatAddress(search));
    } catch {
      setError('No account found. Enter a full name from the list, a wallet address '
        + '(ak_…), an npub, or a hex pubkey.');
    } finally {
      setIsResolving(false);
    }
  };

  const [expanded, setExpanded] = useState(false);
  const listed = search || expanded || close ? suggestions : suggestions.slice(0, 6);
  return (
    <div className="chat-picker">
      <form
        className="chat-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!isResolving && !isSearching) resolveAndOpen();
        }}
      >
        <Search size={17} aria-hidden />
        <input
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(null); }}
          placeholder="Name, address or npub"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          readOnly={isResolving}
          aria-label={close ? 'Chat target' : 'Find a superhero'}
        />
        {value && !isResolving && (
          <button type="button" aria-label="Clear name" onClick={() => { setValue(''); setError(null); }}><X size={16} /></button>
        )}
        <button
          type="submit"
          aria-label="Start"
          title="Start a conversation"
          disabled={!search || isResolving || isSearching}
        >
          {isResolving || isSearching ? <Loader2 className="animate-spin" size={17} /> : <ArrowRight size={17} />}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!looksLikeTarget && !isSearching && !error && query.isError && (
        <p role="alert">
          Couldn’t load names.
          {' '}
          <button type="button" onClick={() => query.refetch()}>Try again</button>
        </p>
      )}
      {!looksLikeTarget && !isSearching && !error && !query.isError && !listed.length && (
        <p role="status">{search ? 'No matches. Try a full name or wallet address.' : 'Enter a wallet address or Nostr public key.'}</p>
      )}
      {!looksLikeTarget && listed.map((account) => (
        <ContactRow
          key={account.address}
          className="chat-result"
          seed={account.address}
          title={account.chainName || formatAddress(account.address)}
          subtitle={account.chainName ? formatAddress(account.address) : undefined}
          trailing={<MessageCircle size={18} aria-hidden />}
          onClick={() => openAccount(account)}
        />
      ))}
      {!looksLikeTarget && listed.length < suggestions.length && (
        <button type="button" className="chat-more" onClick={() => setExpanded(true)}>More superheroes</button>
      )}
    </div>
  );
};

export const StartNewChatDialog = ({ open, onOpenChange, onSelect }: StartNewChatDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="chat-dialog max-w-md">
      <DialogHeader>
        <DialogTitle>New message</DialogTitle>
        <DialogDescription>
          Pick a superhero or enter a name, wallet address, npub or hex public key.
          Direct messages are end-to-end encrypted.
        </DialogDescription>
      </DialogHeader>
      {open && <RecipientPicker onSelect={onSelect} close={() => onOpenChange(false)} />}
    </DialogContent>
  </Dialog>
);
