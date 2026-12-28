/** Lock and open a chat key with a password (NIP-49), without blocking the page. */
import { getPublicKey } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { hexToBytes } from '@noble/hashes/utils.js';
import type { UserKeys } from '../core/types';
import type { Nip49Failure, Nip49Result, Nip49Task } from './nip49-task';

export class ChatKeyError extends Error {
  constructor(readonly reason: Nip49Failure) {
    super(reason === 'wrong-password' ? 'Wrong password.' : 'This chat key cannot be read.');
  }
}

export function keysFromPrivateKey(privateKey: string): UserKeys {
  const bytes = hexToBytes(privateKey);
  const publicKey = getPublicKey(bytes);
  return {
    privateKey, publicKey, npub: nip19.npubEncode(publicKey), nsec: nip19.nsecEncode(bytes),
  };
}

function runInWorker(task: Nip49Task): Promise<Nip49Result> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./nip49.worker.ts', import.meta.url), { type: 'module' });
    // One worker per task: ending it also drops the key and password it held.
    worker.onmessage = (event: MessageEvent<Nip49Result>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('The worker could not start.'));
    };
    worker.postMessage(task);
  });
}

async function run(task: Nip49Task): Promise<string> {
  let result: Nip49Result | undefined;
  if (typeof Worker !== 'undefined') result = await runInWorker(task).catch(() => undefined);
  if (!result) {
    const { runNip49 } = await import('./nip49-task');
    // Let the busy state paint before the page is blocked.
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    result = runNip49(task);
  }
  if (result.ok === false) throw new ChatKeyError(result.reason);
  return result.value;
}

export const encryptChatKey = (keys: UserKeys, password: string): Promise<string> => (
  run({ type: 'encrypt', privateKey: keys.privateKey, password })
);

export const decryptChatKey = async (ncryptsec: string, password: string): Promise<UserKeys> => (
  keysFromPrivateKey(await run({ type: 'decrypt', ncryptsec, password }))
);
