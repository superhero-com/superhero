import type { AbstractRelay } from 'nostr-tools/abstract-relay';

/**
 * Waits up to `timeoutMs` for the relay's NIP-42 AUTH challenge, which
 * nostr-tools keeps on the relay without typing it. Undefined if none came.
 */
export async function waitForAuthChallenge(
  relay: AbstractRelay,
  timeoutMs: number,
): Promise<string | undefined> {
  const challenge = () => (relay as unknown as { challenge?: string }).challenge;
  const deadline = Date.now() + timeoutMs;
  while (!challenge() && Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  return challenge() || undefined;
}
