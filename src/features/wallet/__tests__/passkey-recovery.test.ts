// @vitest-environment node
//
// The recovery property end-to-end: the same passkey must rebuild the same
// wallet from an empty device, and a different PRF output must yield a visibly
// different one — nothing else in the suite would catch a
// silently-different-wallet-on-second-device regression. Real crypto and real
// ceremony code throughout; only `navigator.credentials` is faked, with a
// deterministic per-credential PRF (HMAC-SHA256(credential secret, salt)) so
// re-evaluation behaves like a real authenticator.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  addPasskeyFactor, commitRecoveredWallet, createWalletFromPasskey, deriveRecoveredWallet,
  importWalletWithDek, passkeyUnlockProvider,
} from '../wallet-lifecycle';
import { createInMemoryVaultStore, type VaultStore } from '../vault-store';
import { unlockVault, type VaultRecord } from '../vault-record';
import { deriveAccount } from '../derivation';
import { PRF_UNSUPPORTED } from '../webauthn';

const authenticator = {
  credentials: new Map<string, Uint8Array>(),
  // Credential id by user ID: a second passkey for the same one replaces the first.
  byUserId: new Map<string, string>(),
  nextId: 0,
  // Which credential a discoverable get() "picks" (the OS picker, in miniature).
  pick: '',
  truncate: false,
  refuseGet: false,
};

type PrfOptions = { extensions: { prf: { eval: { first: Uint8Array } } } };

const credential = (id: string, { extensions }: PrfOptions, atCreate: { enabled?: boolean }) => {
  const output = hmac(sha256, authenticator.credentials.get(id)!, extensions.prf.eval.first);
  const first = output.slice(0, authenticator.truncate ? 16 : 32).buffer;
  return {
    rawId: new TextEncoder().encode(id).buffer,
    getClientExtensionResults: () => ({ prf: { ...atCreate, results: { first } } }),
  };
};

const credentials = {
  create: async ({ publicKey }: { publicKey: PrfOptions & { user: { id: Uint8Array } } }) => {
    authenticator.nextId += 1;
    const id = `cred-${authenticator.nextId}`;
    const userId = publicKey.user.id.join();
    authenticator.credentials.delete(authenticator.byUserId.get(userId) ?? '');
    authenticator.byUserId.set(userId, id);
    authenticator.credentials.set(id, crypto.getRandomValues(new Uint8Array(32)));
    authenticator.pick = id;
    return credential(id, publicKey, { enabled: true });
  },
  get: async ({ publicKey }: {
    publicKey: PrfOptions & { allowCredentials?: { id: Uint8Array }[] };
  }) => {
    const [pinned] = publicKey.allowCredentials ?? [];
    const id = pinned ? new TextDecoder().decode(pinned.id) : authenticator.pick;
    if (authenticator.refuseGet || !authenticator.credentials.has(id)) {
      throw new DOMException('The operation was not allowed.', 'NotAllowedError');
    }
    return credential(id, publicKey, {});
  },
};

const unlock = async (record: VaultRecord) => {
  const { factorId, kek } = await passkeyUnlockProvider()(record);
  return (await unlockVault(record, factorId, kek)).mnemonic;
};

describe('passkey recovery', () => {
  beforeEach(() => {
    authenticator.credentials.clear();
    authenticator.byUserId.clear();
    authenticator.nextId = 0;
    authenticator.pick = '';
    authenticator.truncate = false;
    authenticator.refuseGet = false;
    vi.stubGlobal('navigator', { credentials });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves nothing when the new passkey is refused on the second prompt', async () => {
    // create() returns a usable output here, which must not be enough: a passkey
    // that can't be read back would leave a saved wallet nobody can open.
    authenticator.refuseGet = true;
    const store = createInMemoryVaultStore();

    await expect(createWalletFromPasskey(store, { userName: 'w', now: 1 }))
      .rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(authenticator.credentials.size).toBe(1);
    expect(await store.load()).toBeNull();
  });

  it('a new wallet unlocks, and its passkey rebuilds it on an empty device', async () => {
    const deviceA = createInMemoryVaultStore();
    const created = await createWalletFromPasskey(deviceA, { userName: 'w', now: 1 });
    const original = deriveAccount(created.mnemonic, 0).address;
    expect(await unlock((await deviceA.load())!)).toBe(created.mnemonic);

    // Device B: nothing but the (synced) passkey.
    const deviceB = createInMemoryVaultStore();
    const material = await deriveRecoveredWallet(deviceB);
    expect(material.address).toBe(original);

    // Derive persisted nothing — backing out must cost nothing.
    expect(await deviceB.load()).toBeNull();

    const { record } = await commitRecoveredWallet(deviceB, material, 2);
    expect(await deviceB.load()).toEqual(record);

    // The rebuilt record unlocks through the normal pinned ceremony.
    expect(await unlock(record)).toBe(created.mnemonic);
  });

  const saves: Record<string, (store: VaultStore) => Promise<VaultRecord>> = {
    'a create': async (store) => (
      (await createWalletFromPasskey(store, { userName: 'w', now: 1 })).record
    ),
    'a device unlock setup': async (store) => {
      const phrase = `${'abandon '.repeat(11)}about`;
      const { record, dek } = await importWalletWithDek(store, { mnemonic: phrase, passphrase: 'pw', now: 1 });
      return addPasskeyFactor(store, record, dek, { userName: 'w', label: 'This device', now: 1 });
    },
    'a restore': async (store) => (
      (await commitRecoveredWallet(store, await deriveRecoveredWallet(store), 1)).record
    ),
  };

  it.each(Object.keys(saves))('%s takes over the passkey of a refused attempt, and no later attempt replaces it', async (name) => {
    authenticator.refuseGet = true;
    const refused = createWalletFromPasskey(createInMemoryVaultStore(), { userName: 'w', now: 1 });
    await expect(refused).rejects.toMatchObject({ name: 'NotAllowedError' });
    authenticator.refuseGet = false;

    const record = await saves[name](createInMemoryVaultStore());
    expect(authenticator.credentials.size).toBe(1);

    await createWalletFromPasskey(createInMemoryVaultStore(), { userName: 'w', now: 2 });
    expect(authenticator.credentials.size).toBe(2);
    await expect(unlock(record)).resolves.toBeTruthy();
  });

  it('a different credential derives a different wallet (the wrong-pick / PRF-rekey case)', async () => {
    const deviceA = createInMemoryVaultStore();
    const created = await createWalletFromPasskey(deviceA, { userName: 'w', now: 1 });
    const original = deriveAccount(created.mnemonic, 0).address;

    // The picker offers a different credential (e.g. a seed-phrase wallet's
    // device factor, or a rekeyed passkey).
    authenticator.credentials.set('other', crypto.getRandomValues(new Uint8Array(32)));
    authenticator.pick = 'other';

    const material = await deriveRecoveredWallet(createInMemoryVaultStore());
    expect(material.address).not.toBe(original);
  });

  it('refuses to derive or commit over an existing vault', async () => {
    const store = createInMemoryVaultStore();
    const created = await createWalletFromPasskey(store, { userName: 'w', now: 1 });

    await expect(deriveRecoveredWallet(store)).rejects.toThrow(/already exists/);

    const empty = createInMemoryVaultStore();
    const material = await deriveRecoveredWallet(empty);
    // A vault appearing between derive and commit (another tab) must not be clobbered.
    await empty.save((await store.load())!);
    await expect(commitRecoveredWallet(empty, material, 3)).rejects.toThrow(/already exists/);
    expect(await empty.load()).toEqual(created.record);
  });

  it('refuses to unlock when the credential is rekeyed under the same id', async () => {
    // The Apple FB22434584 case in miniature: the same credential id now yields a
    // different PRF output, and the provider is where that has to surface.
    const store = createInMemoryVaultStore();
    const { record } = await createWalletFromPasskey(store, { userName: 'w', now: 1 });
    authenticator.credentials.set(authenticator.pick, crypto.getRandomValues(new Uint8Array(32)));

    await expect(passkeyUnlockProvider()(record)).rejects.toThrow(/could not unlock/i);
  });

  it('a short PRF output fails the derive instead of yielding a weak wallet', async () => {
    authenticator.credentials.set('weak', crypto.getRandomValues(new Uint8Array(32)));
    authenticator.pick = 'weak';
    authenticator.truncate = true;

    const store = createInMemoryVaultStore();
    await expect(deriveRecoveredWallet(store)).rejects.toThrow(PRF_UNSUPPORTED);
    expect(await store.load()).toBeNull();
  });
});
