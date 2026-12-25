/**
 * Chat provider — ported from
 * `superhero-app/src/features/chat/provider/chat.provider.tsx`.
 *
 * Orchestrates the DM plane: multi-phase startup, relay lifecycle, the account-
 * switch guard, and the periodic/visibility reconciliation. Two web-specific
 * adaptations to the mobile original:
 *
 *  1. **Custody.** The transport signs and decrypts ONLY through the revocable
 *     room session identity (`useRoomSession`), never a raw `UserKeys`. When the
 *     session locks (explicit / 30-min idle / tab teardown) services are torn
 *     down and every in-memory atom is cleared, so no plaintext DM survives lock.
 *  2. **Storage.** History is sealed at rest under a non-extractable key derived
 *     from the session nostr secret (`deriveMessageStorageKey`), bound as the
 *     one session KV store (`setChatStore`).
 *
 * Mount this ABOVE the router (see `App.tsx`) so the relay pool survives route
 * changes — a page reload still pays full startup, but in-app navigation does not.
 */
import React, {
  createContext, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';

import { useAccount } from '@/hooks';
import { NostrClient } from '../nostr/nostr-client';
import { NostrEventHandler } from '../nostr/event-handler';
import { incomingDMsFilter, ownEventsFilter } from '../nostr/dm-filters';
import { DirectMessageService } from '../domains/direct-messages/dm.service';
import { ContactService } from '../domains/contacts/contacts.service';
import { ProfileService } from '../domains/profiles/profiles.service';
import { dmMessagesAtom } from '../domains/direct-messages/dm.state';
import { profilesAtom } from '../domains/profiles/profiles.state';
import { contactsAtom } from '../domains/contacts/contacts.state';
import { unreadCountsAtom, chatManifestAtom } from '../domains/conversations/conversations.state';
import {
  chatStatusAtom, relaysAtom, connectedRelaysAtom, activeConversationIdAtom,
  isSyncReadyAtom, isSyncDoneAtom,
} from '../domains/ui.state';
import { loadContacts } from '../domains/contacts/contacts.storage';
import { loadMessages as loadDMMessages } from '../domains/direct-messages/dm.storage';
import { loadProfiles, saveProfile, withProfile } from '../domains/profiles/profiles.storage';
import {
  incrementUnreadCount, getChatManifest, loadUnreadCounts, claimStoredChats,
} from '../domains/conversations/conversations.storage';
import { getDMConversationId } from '../utils/converters';
import { Timing } from '../core/constants';
import { filterAllowedRelays } from '../core/relay-config';
import type {
  Profile, NostrFilter, StoredProfiles,
} from '../core/types';
import { deriveMessageStorageKey } from '../storage/message-storage-key';
import { createIndexedDbKeyValueStore } from '../storage/kv-store';
import { createEncryptedKeyValueStore } from '../storage/encrypted-kv-store';
import { setChatStore, clearChatStore, watchChatStore } from '../storage/chat-store';
import { roomKeySession, lockRoomSession } from '../session/room-session';
import { useRoomSession } from '../hooks/useRoomSession';
import { useChatServiceWorker } from '../hooks/useChatServiceWorker';
import type { NostrIdentityProvider } from '../identity/nostr-identity';

export interface ChatContextValue {
  isConnected: boolean;
  isInitializing: boolean;
  pubkey: string | null;
  profile: Profile | null;
  connectedRelays: string[];
  error: string | null;
  dmService: DirectMessageService | null;
  contactService: ContactService | null;
  profileService: ProfileService | null;
  refreshData: () => Promise<void>;
}

export const ChatContext = createContext<ChatContextValue | null>(null);

const lockedError = () => new Error('Chat session is locked.');

export const ChatProvider = ({ children }: { children: React.ReactNode }) => {
  const { activeAccount } = useAccount();
  const session = useRoomSession();

  const [status, setStatus] = useAtom(chatStatusAtom);
  // Transport safety net: only open sockets to allowlisted origins, even if an
  // off-list relay was persisted by an older build. The seed, the room-config
  // hook and the settings screen are gated too; this is the last line.
  const persistedRelays = useAtomValue(relaysAtom);
  const relays = useMemo(() => filterAllowedRelays(persistedRelays), [persistedRelays]);
  const [connectedRelays, setConnectedRelays] = useAtom(connectedRelaysAtom);
  const [profiles, setProfiles] = useAtom(profilesAtom);
  const setDMMessages = useSetAtom(dmMessagesAtom);
  const setContacts = useSetAtom(contactsAtom);
  const setUnreadCounts = useSetAtom(unreadCountsAtom);
  const setChatManifest = useSetAtom(chatManifestAtom);
  const setSyncReady = useSetAtom(isSyncReadyAtom);
  const setSyncDone = useSetAtom(isSyncDoneAtom);
  const activeConversationId = useAtomValue(activeConversationIdAtom);
  const syncDone = useAtomValue(isSyncDoneAtom);

  const clientRef = useRef<NostrClient | null>(null);
  const eventHandlerRef = useRef<NostrEventHandler | null>(null);
  const dmServiceRef = useRef<DirectMessageService | null>(null);
  const contactServiceRef = useRef<ContactService | null>(null);
  const profileServiceRef = useRef<ProfileService | null>(null);

  // The account + identity the running services belong to (account-switch guard).
  const startedAccountRef = useRef<string | null>(null);
  const startedPubkeyRef = useRef<string | null>(null);

  // Latest values the async event callbacks must read without going stale.
  const activeConversationIdRef = useRef<string | null>(null);
  const profilesRef = useRef<StoredProfiles>({});
  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);
  useEffect(() => { profilesRef.current = profiles; }, [profiles]);

  const [since, setSince] = useState<number>(0);
  const sinceRef = useRef(0);
  useEffect(() => { sinceRef.current = since; }, [since]);

  const clearAtoms = useCallback(() => {
    setDMMessages({});
    setProfiles({});
    setContacts({});
    setUnreadCounts({});
    setChatManifest({});
    setSyncReady(false);
    setSyncDone(false);
    setSince(0);
  }, [
    setDMMessages, setProfiles, setContacts, setUnreadCounts, setChatManifest,
    setSyncReady, setSyncDone,
  ]);

  // Startup retry after relays were unreachable.
  const [startAttempt, setStartAttempt] = useState(0);
  const startFailuresRef = useRef(0);
  const startRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelStartRetry = useCallback(() => {
    if (startRetryRef.current) clearTimeout(startRetryRef.current);
    startRetryRef.current = null;
  }, []);

  /** Drop the relay client and services, but keep the session's history and store. */
  const teardownClient = useCallback(() => {
    clientRef.current?.destroy();
    clientRef.current = null;
    eventHandlerRef.current = null;
    dmServiceRef.current = null;
    contactServiceRef.current = null;
    profileServiceRef.current = null;
    setSyncReady(false);
    setSyncDone(false);
    setConnectedRelays([]);
    setStatus((prev) => ({ ...prev, isConnected: false, isInitializing: false }));
  }, [setSyncReady, setSyncDone, setConnectedRelays, setStatus]);

  const stopServices = useCallback(() => {
    cancelStartRetry();
    startFailuresRef.current = 0;
    teardownClient();
    clearChatStore();
    clearAtoms();
    setStatus((prev) => ({ ...prev, error: null }));
  }, [cancelStartRetry, teardownClient, clearAtoms, setStatus]);

  const startServices = useCallback(async (
    pubkey: string,
    identity: NostrIdentityProvider,
  ) => {
    // A startup retry keeps the last error on screen until it succeeds.
    setStatus((prev) => ({ ...prev, isInitializing: true }));

    // Seal history at rest under the session-derived, non-extractable key.
    const { keys } = roomKeySession;
    if (!keys) throw lockedError();
    const storageKey = await deriveMessageStorageKey(keys.privateKey);
    const device = createIndexedDbKeyValueStore();
    await claimStoredChats(device, pubkey);
    if (roomKeySession.keys !== keys) throw lockedError();
    setChatStore(createEncryptedKeyValueStore(device, storageKey));
    const isStillOpen = watchChatStore();
    const whileOpen = async <T, >(work: Promise<T>): Promise<T> => {
      const result = await work;
      if (!isStillOpen()) throw lockedError();
      return result;
    };

    const client = new NostrClient(identity, relays);
    clientRef.current = client;
    dmServiceRef.current = new DirectMessageService(client, identity);
    contactServiceRef.current = new ContactService();
    const profileService = new ProfileService(client, identity);
    profileServiceRef.current = profileService;

    // Once per peer per session, even when the peer has no profile: contacts'
    // profiles are re-read on every refresh anyway.
    const profileLookups = new Set<string>();
    const lookUpProfile = (peer: string) => {
      if (profileLookups.has(peer) || clientRef.current !== client) return;
      profileLookups.add(peer);
      client.subscribe([{ authors: [peer], kinds: [0] }]);
      profileService.fetchProfile(peer)
        .then((profile) => {
          if (profile && isStillOpen()) setProfiles((prev) => withProfile(prev, peer, profile));
        })
        .catch(() => {});
    };

    const eventHandler = new NostrEventHandler(identity, {
      onDirectMessage: async (event, decrypted, otherPubkey) => {
        try {
          const { message, isNew } = await whileOpen(
            dmServiceRef.current!.processIncomingDM(event, decrypted, otherPubkey),
          );
          setDMMessages((prev) => {
            const existing = prev[otherPubkey] || [];
            const isDuplicate = existing.some((m) => m.id === message.id
              || (m.eventId && message.eventId && m.eventId === message.eventId));
            if (isDuplicate) return prev;
            return { ...prev, [otherPubkey]: [...existing, message] };
          });

          const conversationId = getDMConversationId(otherPubkey);
          setChatManifest((prev) => ({
            ...prev,
            [conversationId]: { type: 'dm', pubkey: otherPubkey, lastActivity: Date.now() },
          }));

          if (isNew && !message.isFromMe
            && activeConversationIdRef.current !== conversationId) {
            await whileOpen(incrementUnreadCount(conversationId).catch(() => {}));
            setUnreadCounts((prev) => ({
              ...prev,
              [conversationId]: (prev[conversationId] || 0) + 1,
            }));
          }

          const contact = await whileOpen(contactServiceRef.current!.ensureContact(otherPubkey));
          setContacts((prev) => ({ ...prev, [otherPubkey]: contact }));

          // Not awaited: the queue runs one DM at a time, and a relay round-trip
          // per peer would hold up every DM behind it.
          if (!profilesRef.current[otherPubkey]) lookUpProfile(otherPubkey);
        } catch {
          // a single malformed DM, or a lock, must not break the queue
        }
      },
      onProfile: async (pubkey_, profile) => {
        if (!isStillOpen()) return;
        setProfiles((prev) => withProfile(prev, pubkey_, profile));
        await saveProfile(pubkey_, profile).catch(() => {});
      },
      onReaction: () => {},
      onEventDeleted: () => {},
    });
    eventHandlerRef.current = eventHandler;

    client.on('event', (event) => eventHandler.queueEvent(event));
    client.on('connected', (relay) => {
      setConnectedRelays((prev) => [...new Set([...prev, relay])]);
    });
    client.on('disconnected', (relay) => {
      setConnectedRelays((prev) => prev.filter((r) => r !== relay));
    });

    // Phase 0 — load persisted state.
    const storedContacts = await whileOpen(loadContacts());
    const contactPubkeys = Object.keys(storedContacts);
    if (contactPubkeys.length > 0) setContacts(storedContacts);
    const storedProfiles = await whileOpen(loadProfiles());
    if (Object.keys(storedProfiles).length > 0) setProfiles(storedProfiles);
    const storedUnread = await whileOpen(loadUnreadCounts());
    if (Object.keys(storedUnread).length > 0) setUnreadCounts(storedUnread);

    const manifest = await whileOpen(getChatManifest());
    setChatManifest(manifest);
    await Promise.all(Object.values(manifest).map(async (info) => {
      if (info && info.type === 'dm' && info.pubkey) {
        const messages = await whileOpen(loadDMMessages(info.pubkey));
        if (messages.length > 0) {
          setDMMessages((prev) => ({ ...prev, [info.pubkey!]: messages }));
        }
      }
    }));

    if (contactPubkeys.length > 0) {
      const profileEvents = await whileOpen(client.fetchEvents([
        { authors: contactPubkeys, kinds: [0], limit: contactPubkeys.length },
      ]));
      profileEvents.forEach((e) => eventHandler.queueEvent(e));
    }

    // Phase 1 — own events.
    const userEvents = await whileOpen(client.fetchEvents([ownEventsFilter(pubkey)]));
    userEvents.forEach((e) => eventHandler.queueEvent(e));
    setSyncReady(true);

    // Phase 2 — incoming DMs.
    const incomingDMs = await whileOpen(client.fetchEvents([incomingDMsFilter(pubkey)]));
    incomingDMs.forEach((e) => eventHandler.queueEvent(e));
    setSyncDone(true);

    // Live subscription.
    const filters: NostrFilter[] = [ownEventsFilter(pubkey), incomingDMsFilter(pubkey)];
    if (contactPubkeys.length > 0) filters.push({ authors: contactPubkeys, kinds: [0] });
    client.subscribe(filters);

    setStatus({
      isConnected: true,
      isInitializing: false,
      keys: null,
      relays,
      connectedRelays: Object.keys(relays),
      error: null,
      lastActivity: Date.now(),
    });
  }, [
    relays, setStatus, setConnectedRelays, setDMMessages, setProfiles, setContacts,
    setUnreadCounts, setChatManifest, setSyncReady, setSyncDone,
  ]);

  const refreshData = useCallback(async () => {
    const client = clientRef.current;
    const pubkey = startedPubkeyRef.current;
    if (!client || !pubkey) return;
    try {
      const currentContacts = await loadContacts();
      const contactPubkeys = Object.keys(currentContacts);
      const filters: NostrFilter[] = [ownEventsFilter(pubkey), incomingDMsFilter(pubkey)];
      if (contactPubkeys.length > 0) filters.push({ authors: contactPubkeys, kinds: [0] });
      const events = await client.fetchEvents(filters);
      events.forEach((e) => eventHandlerRef.current?.queueEvent(e));
    } catch {
      // best-effort reconciliation
    } finally {
      // `since` schedules the next refresh, so a failed one must still advance it.
      if (clientRef.current === client) setSince(Date.now());
    }
  }, []);

  // Startup / account-switch / lock orchestration.
  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      // Account switch: fires even if the (stale) session still holds the old
      // key. Drop the key, clear the screen, then wait for a fresh unlock of the
      // new account, which wipes what the old one stored (`claimStoredChats`).
      if (startedAccountRef.current && startedAccountRef.current !== activeAccount) {
        lockRoomSession();
        stopServices();
        startedAccountRef.current = null;
        startedPubkeyRef.current = null;
        return;
      }

      const { pubkey, identity, isUnlocked } = session;
      if (!activeAccount || !isUnlocked || !pubkey || !identity) {
        // Keyed on the account, not the pubkey: a failed start clears the pubkey
        // but keeps decrypted history on screen, which a lock must still wipe.
        if (startedAccountRef.current) {
          stopServices();
          startedPubkeyRef.current = null;
          startedAccountRef.current = null;
        }
        return;
      }

      if (startedPubkeyRef.current === pubkey) return;

      startedAccountRef.current = activeAccount;
      startedPubkeyRef.current = pubkey;
      try {
        await startServices(pubkey, identity);
        startFailuresRef.current = 0;
      } catch (error) {
        if (cancelled) return;
        startedPubkeyRef.current = null;
        teardownClient();
        setStatus((prev) => ({
          ...prev,
          error: error instanceof Error ? error.message : 'Failed to start chat',
        }));
        const delay = Math.min(
          Timing.START_RETRY_DELAY_MS * 2 ** startFailuresRef.current,
          Timing.START_RETRY_MAX_DELAY_MS,
        );
        startFailuresRef.current += 1;
        cancelStartRetry();
        startRetryRef.current = setTimeout(() => {
          startRetryRef.current = null;
          setStartAttempt((attempt) => attempt + 1);
        }, delay);
      }
    };
    sync();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAccount, session.isUnlocked, session.pubkey, startAttempt]);

  // Periodic reconciliation (a backgrounded tab throttles this timer, so the
  // visibility handler below is the real catch-up path on the web).
  useEffect(() => {
    if (!syncDone || !startedPubkeyRef.current) return undefined;
    const delay = sinceRef.current === 0
      ? Timing.INITIAL_FETCH_DELAY_MS
      : Timing.PERIODIC_FETCH_INTERVAL_MS;
    const timer = setTimeout(() => { refreshData(); }, delay);
    return () => clearTimeout(timer);
  }, [since, syncDone, refreshData]);

  // Reconcile on tab focus — a browser tab that was backgrounded may have missed
  // live events while its socket/timer were throttled.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && syncDone && startedPubkeyRef.current) refreshData();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [syncDone, refreshData]);

  // Push relay-set edits (from the settings screen) into the running client so
  // subsequent reads/writes use them without a session restart. No-op until the
  // client exists; startup already seeds the client from the same atom.
  useEffect(() => { clientRef.current?.updateRelays(relays); }, [relays]);

  // Teardown on unmount.
  useEffect(() => () => {
    cancelStartRetry();
    clientRef.current?.destroy();
  }, [cancelStartRetry]);

  // Scoped to /chat, and registered only once the user is on a chat route — see
  // the hook for why a visitor who never opens chat must not carry the worker.
  useChatServiceWorker(Object.keys(relays).length);

  const value = useMemo<ChatContextValue>(() => ({
    isConnected: status.isConnected,
    isInitializing: status.isInitializing,
    pubkey: startedPubkeyRef.current,
    profile: session.pubkey ? profiles[session.pubkey] ?? null : null,
    connectedRelays,
    error: status.error,
    dmService: dmServiceRef.current,
    contactService: contactServiceRef.current,
    profileService: profileServiceRef.current,
    refreshData,
  }), [
    status.isConnected, status.isInitializing, status.error,
    session.pubkey, profiles, connectedRelays, refreshData,
  ]);

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};
