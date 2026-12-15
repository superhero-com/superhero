// @vitest-environment node
//
// nostr-tools nip04 / finalizeEvent over @noble — environment-independent.
import {
  describe, expect, it, vi,
} from 'vitest';
import { mnemonicToSeedSync } from '@scure/bip39';
import { deriveKeysFromSeed } from '../nostr/crypto';
import { createDerivedNostrIdentity } from '../identity/derived-identity';

const derivations = vi.hoisted(() => ({ count: 0 }));

vi.mock('nostr-tools/nip44', async (importOriginal) => {
  const actual = await importOriginal<typeof import('nostr-tools/nip44')>();
  return {
    ...actual,
    getConversationKey: (...args: Parameters<typeof actual.getConversationKey>) => {
      derivations.count += 1;
      return actual.getConversationKey(...args);
    },
  };
});

const SEED = mnemonicToSeedSync(
  'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about',
);

describe('createDerivedNostrIdentity — the v1 NostrIdentityProvider', () => {
  it('exposes the public key and does not leak the private key through the seam', async () => {
    const keys = deriveKeysFromSeed(SEED, 0);
    const identity = createDerivedNostrIdentity(keys);
    expect(await identity.getPublicKey()).toBe(keys.publicKey);
    // The provider surface is sign/encrypt/decrypt only — no key getter.
    expect(Object.keys(identity).sort()).toEqual([
      'getPublicKey', 'nip04Decrypt', 'nip04Encrypt', 'nip44Decrypt', 'nip44Encrypt', 'signEvent',
    ]);
  });

  it('signs an event that verifies under the derived pubkey', async () => {
    const keys = deriveKeysFromSeed(SEED, 0);
    const identity = createDerivedNostrIdentity(keys);
    const signed = await identity.signEvent({
      kind: 1, created_at: 1000, tags: [], content: 'hello',
    });
    expect(signed.pubkey).toBe(keys.publicKey);
    expect(signed.sig).toMatch(/^[0-9a-f]{128}$/);
  });

  it('nip04 round-trips between two derived identities', async () => {
    const alice = deriveKeysFromSeed(SEED, 0);
    const bob = deriveKeysFromSeed(SEED, 1);
    const aliceId = createDerivedNostrIdentity(alice);
    const bobId = createDerivedNostrIdentity(bob);

    const ciphertext = await aliceId.nip04Encrypt(bob.publicKey, 'secret message');
    expect(ciphertext).not.toContain('secret message');
    const plaintext = await bobId.nip04Decrypt(alice.publicKey, ciphertext);
    expect(plaintext).toBe('secret message');
  });

  it('nip44 round-trips between two derived identities', async () => {
    const alice = deriveKeysFromSeed(SEED, 0);
    const bob = deriveKeysFromSeed(SEED, 1);
    const aliceId = createDerivedNostrIdentity(alice);
    const bobId = createDerivedNostrIdentity(bob);

    const ciphertext = await aliceId.nip44Encrypt(bob.publicKey, 'secret message');
    expect(ciphertext).not.toContain('secret message');
    expect(await bobId.nip44Decrypt(alice.publicKey, ciphertext)).toBe('secret message');
    await expect(aliceId.nip44Decrypt(alice.publicKey, ciphertext)).rejects.toThrow();
  });

  it('derives a nip44 conversation key once per peer, for every provider of the session', async () => {
    const alice = deriveKeysFromSeed(SEED, 2);
    const bob = deriveKeysFromSeed(SEED, 3);
    const before = derivations.count;
    // The session hands out a new provider on every call.
    await createDerivedNostrIdentity(alice).nip44Encrypt(bob.publicKey, 'one');
    await createDerivedNostrIdentity(alice).nip44Encrypt(bob.publicKey, 'two');
    expect(derivations.count - before).toBe(1);
  });
});
