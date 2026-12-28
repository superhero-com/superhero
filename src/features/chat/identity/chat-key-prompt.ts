/**
 * Asks the user for the password of a stored chat key. The dialog that shows the request is
 * mounted by the link gate; without it a request fails at once instead of hanging.
 */
import type { UserKeys } from '../core/types';
import type { StoredChatKey } from './chat-key-store';

export interface ChatPasswordRequest {
  id: number;
  key: StoredChatKey;
  resolve: (keys: UserKeys) => void;
  cancel: () => void;
}

/** The user closed the password dialog; there is nothing to report. */
export class ChatUnlockCancelled extends Error {}

type Host = (request: ChatPasswordRequest) => void;

let host: Host | null = null;
let nextId = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export const isChatPasswordPromptMounted = (): boolean => host !== null;

export function subscribeChatPasswordPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function mountChatPasswordPrompt(next: Host): () => void {
  host = next;
  notify();
  return () => {
    if (host !== next) return;
    host = null;
    notify();
  };
}

export function requestChatPassword(key: StoredChatKey): Promise<UserKeys> {
  return new Promise((resolve, reject) => {
    if (!host) {
      reject(new Error('The chat password prompt is not ready.'));
      return;
    }
    nextId += 1;
    host({
      id: nextId, key, resolve, cancel: () => reject(new ChatUnlockCancelled('Chat unlock was cancelled.')),
    });
  });
}
