/** NIP-49 work shared by the worker and its main-thread fallback. */
import { decrypt, encrypt } from 'nostr-tools/nip49';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

/** scrypt cost 2^16: the nostr-tools default, which phones can also open. */
const LOG_N = 16;

export type Nip49Task =
  | { type: 'encrypt'; privateKey: string; password: string }
  | { type: 'decrypt'; ncryptsec: string; password: string };

export type Nip49Failure = 'wrong-password' | 'damaged';
export type Nip49Result = { ok: true; value: string } | { ok: false; reason: Nip49Failure };

export function runNip49(task: Nip49Task): Nip49Result {
  let bytes: Uint8Array | undefined;
  try {
    if (task.type === 'encrypt') {
      bytes = hexToBytes(task.privateKey);
      return { ok: true, value: encrypt(bytes, task.password, LOG_N) };
    }
    bytes = decrypt(task.ncryptsec, task.password);
    return { ok: true, value: bytesToHex(bytes) };
  } catch (error) {
    // The cipher reports a password that does not fit as a bad authentication tag.
    const wrongPassword = error instanceof Error && /\btag\b/i.test(error.message);
    return { ok: false, reason: wrongPassword ? 'wrong-password' : 'damaged' };
  } finally {
    bytes?.fill(0);
  }
}
