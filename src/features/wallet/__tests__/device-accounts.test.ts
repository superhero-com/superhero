// @vitest-environment node
import {
  describe, expect, it, vi,
} from 'vitest';
import {
  defaultAccountLabel,
  deriveAccountAddress,
  nextAccountIndex,
  revealRecoveryPhrase,
  withAccount,
  withActive,
  withoutAccount,
} from '../device-accounts';
import { deriveAccount } from '../derivation';
import { manifestForFirstAccount } from '../manifest-store';
import { createVault, type FactorEnrollment } from '../vault-record';
import { kekFromPassphrase, type Argon2idKdf } from '../factors';
import type { UnlockProvider } from '../inline-signer';
import type { WalletManifest } from '../types';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const A0 = deriveAccount(MNEMONIC, 0).address;
const A1 = deriveAccount(MNEMONIC, 1).address;
const A2 = deriveAccount(MNEMONIC, 2).address;

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

async function vaultWithPassphrase(pass: string) {
  const kdf: Argon2idKdf = {
    alg: 'argon2id', salt: b64(crypto.getRandomValues(new Uint8Array(16))), m: 256, t: 1, p: 1,
  };
  const enrollment: FactorEnrollment = {
    id: 'f1', type: 'passphrase', label: 'passphrase', createdAt: 0, kdf, kek: await kekFromPassphrase(pass, kdf),
  };
  const record = await createVault(MNEMONIC, enrollment, 1);
  const unlock = vi.fn<UnlockProvider>(async (rec) => ({
    factorId: rec.factors[0].id,
    kek: await kekFromPassphrase(pass, rec.factors[0].kdf as Argon2idKdf),
  }));
  return { record, unlock };
}

const three = (): WalletManifest => ({
  accounts: [
    { index: 0, address: A0, label: 'Account 1' },
    { index: 1, address: A1, label: 'Account 2' },
    { index: 2, address: A2, label: 'Account 3' },
  ],
  activeAddress: A1,
});

describe('device accounts: list changes', () => {
  it('derives each account at its own index from the one phrase', () => {
    expect(new Set([A0, A1, A2]).size).toBe(3);
  });

  it('takes the lowest free index, so a removed account comes back at its old address', () => {
    expect(nextAccountIndex(null)).toBe(0);
    expect(nextAccountIndex(three())).toBe(3);
    expect(nextAccountIndex(withoutAccount(three(), A1))).toBe(1);
  });

  it('names a new account with the first free "Account N"', () => {
    expect(defaultAccountLabel(manifestForFirstAccount(A0))).toBe('Account 2');
    expect(defaultAccountLabel(withoutAccount(three(), A1))).toBe('Account 4');
  });

  it('adding makes the new account active and keeps index order', () => {
    const next = withAccount(manifestForFirstAccount(A0), { index: 2, address: A2, label: 'Account 2' });
    expect(next.activeAddress).toBe(A2);
    expect(next.accounts.map((a) => a.index)).toEqual([0, 2]);
    // Adding an address twice does not duplicate it.
    expect(withAccount(next, { index: 2, address: A2, label: 'x' }).accounts).toHaveLength(2);
  });

  it('switching only moves the active pointer, and ignores unknown addresses', () => {
    expect(withActive(three(), A2).activeAddress).toBe(A2);
    expect(withActive(three(), 'ak_unknown')).toEqual(three());
  });

  it('removing the active account hands over to the lowest index left', () => {
    const next = withoutAccount(three(), A1);
    expect(next.accounts.map((a) => a.address)).toEqual([A0, A2]);
    expect(next.activeAddress).toBe(A0);
    expect(withoutAccount(three(), A2).activeAddress).toBe(A1);
  });

  it('never removes the last account: that is a full log out instead', () => {
    expect(() => withoutAccount(manifestForFirstAccount(A0), A0)).toThrow(/only account/);
  });
});

describe('device accounts: unlock', () => {
  it('adding derives the next address under an "add-account" prompt, not a signature', async () => {
    const { record, unlock } = await vaultWithPassphrase('pw');
    await expect(deriveAccountAddress(record, unlock, 1)).resolves.toBe(A1);
    expect(unlock).toHaveBeenCalledWith(record, { kind: 'add-account' });
  });

  it('showing the phrase asks under its own "export-phrase" prompt', async () => {
    const { record, unlock } = await vaultWithPassphrase('pw');
    await expect(revealRecoveryPhrase(record, unlock)).resolves.toBe(MNEMONIC);
    expect(unlock).toHaveBeenCalledWith(record, { kind: 'export-phrase' });
  });

  it('a cancelled prompt adds nothing', async () => {
    const { record } = await vaultWithPassphrase('pw');
    const cancel: UnlockProvider = () => Promise.reject(new Error('cancelled'));
    await expect(deriveAccountAddress(record, cancel, 1)).rejects.toThrow('cancelled');
  });
});
