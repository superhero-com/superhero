/**
 * useMessages — messages + send + read state for one DM conversation.
 * Ported from `superhero-app/src/features/chat/hooks/useMessages.ts` (the
 * GiftedChat-specific `messagesForGiftedChat` is kept as a newest-first array the
 * web thread renders in reverse).
 */
import { useAtom, useSetAtom } from 'jotai';
import { useCallback, useEffect, useMemo } from 'react';

import { dmMessagesAtom } from '../domains/direct-messages/dm.state';
import { track } from '../../../lib/journey';
import { unreadCountsAtom } from '../domains/conversations/conversations.state';
import { activeConversationIdAtom } from '../domains/ui.state';
import { clearUnreadCount } from '../domains/conversations/conversations.storage';
import {
  loadMessages as loadDMMessages,
  markAsRead as persistReadReceipt,
} from '../domains/direct-messages/dm.storage';
import { watchChatStore } from '../storage/chat-store';
import { parseConversationId } from '../utils/converters';
import { useChat } from './useChat';
import type { ConversationMessage } from '../core/types';

export function useMessages(conversationId?: string) {
  const [dmMessages, setDMMessages] = useAtom(dmMessagesAtom);
  const [unreadCounts, setUnreadCounts] = useAtom(unreadCountsAtom);
  const setActiveConversationId = useSetAtom(activeConversationIdAtom);
  const { dmService } = useChat();

  const conversationType = useMemo(() => {
    if (!conversationId) return null;
    try {
      return parseConversationId(conversationId);
    } catch {
      return null;
    }
  }, [conversationId]);

  const messages = useMemo((): ConversationMessage[] => {
    if (!conversationType) return [];
    return (dmMessages[conversationType.id] || []) as ConversationMessage[];
  }, [conversationType, dmMessages]);

  const sortedMessages = useMemo(
    () => [...messages].sort((a, b) => a.createdAt - b.createdAt),
    [messages],
  );

  const messagesForGiftedChat = useMemo(
    () => [...messages].sort((a, b) => b.createdAt - a.createdAt),
    [messages],
  );

  // Mark the conversation active + hydrate from storage on first open.
  useEffect(() => {
    if (!conversationId || !conversationType) return undefined;
    setActiveConversationId(conversationId);

    const pubkey = conversationType.id;
    if (!dmMessages[pubkey]) {
      const isStillOpen = watchChatStore();
      loadDMMessages(pubkey).then((loaded) => {
        if (loaded.length > 0 && isStillOpen()) {
          setDMMessages((prev) => ({ ...prev, [pubkey]: loaded }));
        }
      }).catch(() => {});
    }

    return () => setActiveConversationId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, conversationType]);

  // Not only on open: the counts load after an unlock, when the thread may be open already.
  const unreadCount = conversationId ? unreadCounts[conversationId] || 0 : 0;
  useEffect(() => {
    if (!conversationId || unreadCount === 0) return;
    setUnreadCounts((prev) => ({ ...prev, [conversationId]: 0 }));
    clearUnreadCount(conversationId).catch(() => {});
  }, [conversationId, unreadCount, setUnreadCounts]);

  const sendMessage = useCallback(async (content: string) => {
    if (!conversationType) throw new Error('No active conversation');
    if (!dmService) throw new Error('DM service not available');
    const pubkey = conversationType.id;
    const isStillOpen = watchChatStore();
    const message = await dmService.sendMessage(pubkey, content);
    track('chat_message_sent');
    if (!isStillOpen()) return;
    setDMMessages((prev) => {
      const existing = prev[pubkey] || [];
      const isDuplicate = existing.some((m) => m.id === message.id
        || (m.eventId && message.eventId && m.eventId === message.eventId));
      if (isDuplicate) return prev;
      return { ...prev, [pubkey]: [...existing, message] };
    });
  }, [conversationType, dmService, setDMMessages]);

  const markAsRead = useCallback(async (messageId: string) => {
    if (!conversationType) return;
    await persistReadReceipt(conversationType.id, messageId);
  }, [conversationType]);

  const lastMessage = sortedMessages[sortedMessages.length - 1];

  return {
    messages: sortedMessages,
    messagesForGiftedChat,
    sendMessage,
    markAsRead,
    unreadCount,
    lastMessage,
  };
}
