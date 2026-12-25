// @vitest-environment node
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { fillDiskOnNextWrite, IDBDatabase, installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { deriveSigner } from '../derivation';
import { createInlineWalletSigner } from '../inline-signer';
import type { VaultRecord } from '../vault-record';
import { createInMemoryVaultStore, createIndexedDbVaultStore } from '../vault-store';
import { importWallet, passphraseUnlockProvider } from '../wallet-lifecycle';

const MNEMONIC = `${'abandon '.repeat(11)}about`;
const ADDRESS = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';

// The store keeps the record as it is, so its content does not matter here.
const record = (createdAt: number) => (
  { version: 1, createdAt, factors: [] }
) as unknown as VaultRecord;

beforeEach(installIndexedDb);

// The other wallet specs use the in-memory store, so it has to behave like the real one.
describe.each([
  ['in-memory', () => createInMemoryVaultStore()],
  ['IndexedDB', createIndexedDbVaultStore],
])('%s vault store', (_name, createStore) => {
  it('has no vault on a new device', async () => {
    expect(await createStore().load()).toBeNull();
  });

  it('returns the vault it saved', async () => {
    const store = createStore();
    await store.save(record(1));
    expect(await store.load()).toEqual(record(1));
  });

  it('keeps one vault: a later save replaces the earlier one', async () => {
    const store = createStore();
    await store.save(record(1));
    await store.save(record(2));
    expect(await store.load()).toEqual(record(2));
  });

  it('is empty again once cleared, and can be cleared when empty', async () => {
    const store = createStore();
    await store.clear();
    await store.save(record(1));
    await store.clear();
    expect(await store.load()).toBeNull();
  });
});

describe('a wallet kept in the browser', () => {
  it('still signs for the same account after a reload', async () => {
    await importWallet(createIndexedDbVaultStore(), { mnemonic: MNEMONIC, passphrase: 'pw', now: 1 });

    const afterReload = (await createIndexedDbVaultStore().load())!;
    const signer = createInlineWalletSigner({
      address: ADDRESS, index: 0, record: afterReload, unlock: passphraseUnlockProvider('pw'),
    });

    expect(await signer.signMessage('hi')).toEqual(await deriveSigner(MNEMONIC, 0).signMessage('hi'));
  });

  it('is not overwritten by importing another one from a second tab', async () => {
    const first = await importWallet(createIndexedDbVaultStore(), {
      mnemonic: MNEMONIC, passphrase: 'pw', now: 1,
    });

    await expect(importWallet(createIndexedDbVaultStore(), {
      mnemonic: MNEMONIC, passphrase: 'other', now: 2,
    })).rejects.toThrow(/already exists/);
    expect(await createIndexedDbVaultStore().load()).toEqual(first);
  });

  it('is not reported as saved when the browser could not store it', async () => {
    fillDiskOnNextWrite();

    await expect(importWallet(createIndexedDbVaultStore(), {
      mnemonic: MNEMONIC, passphrase: 'pw', now: 1,
    })).rejects.toThrow('The disk is full.');
    expect(await createIndexedDbVaultStore().load()).toBeNull();
  });

  it('is on the disk itself, past any buffer, before it is reported as saved', async () => {
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');

    await createIndexedDbVaultStore().save(record(1));

    expect(transaction).toHaveBeenCalledWith('vault', 'readwrite', { durability: 'strict' });
  });

  it('keeps the previous vault when an update could not be stored', async () => {
    const store = createIndexedDbVaultStore();
    await store.save(record(1));
    fillDiskOnNextWrite();

    await expect(store.save(record(2))).rejects.toThrow('The disk is full.');
    expect(await store.load()).toEqual(record(1));
  });
});
