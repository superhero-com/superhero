/**
 * The chat recovery file, shared with the mobile app: plain text with a NIP-49 `ncryptsec1…`
 * token on its own line. Readers look for that token anywhere and ignore all other text.
 */
import * as nip19 from 'nostr-tools/nip19';
import { bytesToHex } from '@noble/hashes/utils.js';
import { keysFromPrivateKey } from './chat-key-crypto';
import type { UserKeys } from '../core/types';

/** Recovery files are under 1 kB; anything much larger is the wrong file. */
export const MAX_RECOVERY_FILE_BYTES = 64 * 1024;

export const shortNpub = (npub: string): string => `${npub.slice(0, 9)}…${npub.slice(-4)}`;

export const recoveryFileName = (npub: string): string => (
  `superhero-chat-${npub.slice(5, 13)}.txt`
);

export interface RecoveryFileText {
  title: string;
  hint: string;
  wallet: string;
  chat: string;
}

export function buildRecoveryFile(
  key: { address: string; npub: string; ncryptsec: string },
  text: RecoveryFileText,
): string {
  return [
    text.title,
    text.hint,
    '',
    `${text.wallet}: ${key.address}`,
    `${text.chat}: ${key.npub}`,
    '',
    key.ncryptsec,
    '',
  ].join('\n');
}

export type RecoveredKey =
  | { type: 'encrypted'; ncryptsec: string }
  | { type: 'plain'; keys: UserKeys };

/** Finds a chat key in a recovery file or pasted text. Null when there is none. */
export function parseRecovery(text: string): RecoveredKey | null {
  const encrypted = text.match(/ncryptsec1[02-9ac-hj-np-z]+/);
  if (encrypted) return { type: 'encrypted', ncryptsec: encrypted[0] };
  const plain = text.match(/nsec1[02-9ac-hj-np-z]+/);
  if (!plain) return null;
  try {
    const decoded = nip19.decode(plain[0]);
    if (decoded.type !== 'nsec') return null;
    return { type: 'plain', keys: keysFromPrivateKey(bytesToHex(decoded.data)) };
  } catch {
    return null;
  }
}

export function downloadRecoveryFile(npub: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = recoveryFileName(npub);
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari reads the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
