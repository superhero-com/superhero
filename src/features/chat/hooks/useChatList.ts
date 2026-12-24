/**
 * useChatList — all data shaping for the chat inbox (`views/InboxView`). Turns
 * the raw DM `Conversation`s (from `useConversations()` + `profilesAtom`) and the
 * authoritative token-gated rooms (`useGatedRooms()`) into the unified
 * {@link ChatListRow} list the view renders. Ported from
 * `superhero-app/src/features/chat/hooks/useChatList.ts`, trimmed to the two
 * planes the PWA ships — DMs and Communities (NIP-28 channels and user groups are
 * out of scope).
 *
 * Tab composition: **All** = communities first (persistent rooms carry no
 * last-message timestamp) then DMs by last activity; **Communities** = rooms
 * only; **DMs** = direct messages only; **Nearby** = one chat per friend near
 * right now (see {@link nearbyChatRows}), there while Friends nearby is sharing
 * and nothing is known to stop matches.
 */
import { useAtomValue } from 'jotai';
import { useMemo } from 'react';

import type { NearbyLevel } from '@/features/proximity/labels';
import { useNearbySummary } from '@/features/proximity/nearby-summary';
import type { NearbyRow } from '@/features/proximity/view';
import { formatAddress } from '@/utils/address';

import { profilesAtom } from '../domains/profiles/profiles.state';
import { hexToNpub } from '../utils/converters';
import { formatContactName, formatMessagePreview } from '../utils/formatters';
import { useChat } from './useChat';
import { useConversations } from './useConversations';
import { useGatedRooms, type GatedRoomSummary } from './useGatedRooms';

export type ChatTab = 'all' | 'communities' | 'dms' | 'nearby';

/** A DM row as rendered by the inbox. */
export interface ChatConversation {
  kind: 'dm';
  peerId: string;
  address: string;
  displayName: string;
  chainName: string | null;
  bio: string | null;
  lastMessage?: string;
  lastMessageTimestamp?: number;
  unreadCount: number;
  lastMessageSentByMe: boolean;
  deliveryStatus?: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  isRequest?: boolean;
}

/** One row in the unified inbox — a community (token-gated room) or a DM. */
export type ChatListRow =
  | { kind: 'room'; room: GatedRoomSummary }
  | {
    kind: 'dm';
    conversation: ChatConversation;
    /** Nearby tab only: how close this friend is right now. */
    near?: NearbyLevel;
  };

export interface UseChatListParams {
  activeTab: ChatTab;
  searchQuery: string;
}

export interface UseChatListResult {
  /** The tab to show: Nearby falls back to All while its tab is gone. */
  tab: ChatTab;
  /** Whether to show the Nearby tab; it stays while Friends nearby checks again. */
  nearbyTab: boolean;
  rows: ChatListRow[];
  conversations: ChatConversation[];
  rooms: GatedRoomSummary[];
  counts: { all: number; communities: number; dms: number; nearby: number };
  roomsLoading: boolean;
  refresh: () => Promise<void>;
}

/**
 * The Nearby tab: one row per friend near right now, closest first. A friend we
 * already chat with shows that chat; for anyone else it's a new one, keyed and
 * drawn as the chat list will once it starts (their chat key and npub).
 */
export function nearbyChatRows(
  nearby: readonly NearbyRow[],
  conversations: readonly ChatConversation[],
): Extract<ChatListRow, { kind: 'dm' }>[] {
  const byPeer = new Map(conversations.map((conv) => [conv.peerId.toLowerCase(), conv]));
  return nearby.map((friend) => ({
    kind: 'dm',
    near: friend.match,
    conversation: byPeer.get(friend.pubkey.toLowerCase()) ?? {
      kind: 'dm',
      peerId: friend.pubkey,
      address: hexToNpub(friend.pubkey),
      displayName: friend.name ?? formatAddress(friend.address, 6),
      chainName: null,
      bio: null,
      unreadCount: 0,
      lastMessageSentByMe: false,
    },
  }));
}

const matchesSearch = (conv: ChatConversation, query: string) => (
  conv.displayName.toLowerCase().includes(query)
  || conv.address.toLowerCase().includes(query)
  || !!conv.lastMessage?.toLowerCase().includes(query)
);

export function useChatList({ activeTab, searchQuery }: UseChatListParams): UseChatListResult {
  const { refreshData, pubkey: myPublicKey } = useChat();
  const { nearby, canMatch: nearbyTab } = useNearbySummary();
  const { conversations } = useConversations();
  const {
    rooms: gatedRooms, isLoading: roomsLoading, refresh: refreshGatedRooms,
  } = useGatedRooms();
  const profiles = useAtomValue(profilesAtom);

  const dmConversationList = useMemo<ChatConversation[]>(() => conversations
    .filter((conv) => conv.type === 'dm')
    .filter((conv) => !!conv.contact && conv.contact.pubkey !== myPublicKey)
    .map((conv) => {
      const contact = conv.contact!;
      const profile = profiles[contact.pubkey];
      const { lastMessage } = conv;
      const isRequest = !contact.nickname;
      return {
        kind: 'dm' as const,
        peerId: contact.pubkey,
        address: contact.npub || contact.pubkey,
        displayName: formatContactName(contact, profile),
        chainName: profile?.name || null,
        bio: isRequest ? 'New chat request' : (profile?.about || null),
        lastMessage: lastMessage ? formatMessagePreview(lastMessage.content, 50) : undefined,
        lastMessageTimestamp: lastMessage?.createdAt || lastMessage?.timestamp,
        unreadCount: conv.unreadCount,
        lastMessageSentByMe: lastMessage?.isFromMe || false,
        deliveryStatus: lastMessage?.status?.type,
        isRequest,
      };
    }), [conversations, myPublicKey, profiles]);

  const tab: ChatTab = activeTab === 'nearby' && !nearbyTab ? 'all' : activeTab;

  const conversationList = useMemo(() => {
    const list = tab === 'communities' || tab === 'nearby' ? [] : dmConversationList;
    return [...list].sort(
      (a, b) => (b.lastMessageTimestamp || 0) - (a.lastMessageTimestamp || 0),
    );
  }, [tab, dmConversationList]);

  const conversationsFiltered = useMemo(() => {
    if (!searchQuery.trim()) return conversationList;
    const query = searchQuery.toLowerCase();
    return conversationList.filter((conv) => matchesSearch(conv, query));
  }, [conversationList, searchQuery]);

  const nearbyFiltered = useMemo(() => {
    if (tab !== 'nearby') return [];
    const query = searchQuery.trim().toLowerCase();
    return nearbyChatRows(nearby, dmConversationList)
      .filter(({ conversation }) => !query || matchesSearch(conversation, query));
  }, [tab, nearby, dmConversationList, searchQuery]);

  const roomsFiltered = useMemo(() => {
    if (!searchQuery.trim()) return gatedRooms;
    const query = searchQuery.toLowerCase();
    return gatedRooms.filter((room) => room.symbol.toLowerCase().includes(query)
      || room.sale_address.toLowerCase().includes(query));
  }, [gatedRooms, searchQuery]);

  const rows = useMemo<ChatListRow[]>(() => {
    const roomRows: ChatListRow[] = roomsFiltered.map((room) => ({ kind: 'room', room }));
    const dmRows: ChatListRow[] = conversationsFiltered.map(
      (conversation) => ({ kind: 'dm', conversation }),
    );
    if (tab === 'communities') return roomRows;
    if (tab === 'dms') return dmRows;
    if (tab === 'nearby') return nearbyFiltered;
    return [...roomRows, ...dmRows];
  }, [tab, roomsFiltered, conversationsFiltered, nearbyFiltered]);

  const counts = useMemo(() => ({
    all: dmConversationList.length + gatedRooms.length,
    communities: gatedRooms.length,
    dms: dmConversationList.length,
    nearby: nearby.length,
  }), [dmConversationList.length, gatedRooms.length, nearby.length]);

  const refresh = async () => {
    await Promise.all([refreshData(), refreshGatedRooms()]);
  };

  return {
    tab,
    nearbyTab,
    rows,
    conversations: conversationsFiltered,
    rooms: roomsFiltered,
    counts,
    roomsLoading,
    refresh,
  };
}
