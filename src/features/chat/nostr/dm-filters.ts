/**
 * The DM plane's own reads, shared by startup, the live subscription and the
 * periodic refresh.
 *
 * Neither carries a `limit`: the chat relay caps every filter in a REQ at the
 * smallest limit in it, and a live subscription sends all its filters in one REQ.
 */
import { NostrKind } from '../core/constants';
import type { NostrFilter } from '../core/types';

/**
 * Our profile and the DMs we sent. Naming kind 4 makes the chat relay ask for
 * AUTH; without it, the relay answers but leaves our DMs out. It also keeps our
 * room messages from filling the relay's per-filter cap.
 */
export const ownEventsFilter = (pubkey: string): NostrFilter => ({
  authors: [pubkey],
  kinds: [NostrKind.Metadata, NostrKind.EncryptedDirectMessage],
});

export const incomingDMsFilter = (pubkey: string): NostrFilter => ({
  kinds: [NostrKind.EncryptedDirectMessage],
  '#p': [pubkey],
});
