// @vitest-environment node
import {
  buildTx, decode, encode, Encoding, getExecutionCost, InvalidTxError, Tag, type Node,
} from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createInlineSdkAccount } from '../inline-sdk-account';
import { createInMemoryVaultStore } from '../vault-store';
import { deriveSigner } from '../derivation';
import { createVault, type FactorEnrollment, type VaultRecord } from '../vault-record';
import { kekFromPassphrase, type Argon2idKdf } from '../factors';
import type { UnlockProvider } from '../inline-signer';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const GOLDEN0 = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

async function passphraseEnrollment(pass: string): Promise<FactorEnrollment> {
  const kdf: Argon2idKdf = {
    alg: 'argon2id', salt: b64(crypto.getRandomValues(new Uint8Array(16))), m: 256, t: 1, p: 1,
  };
  return {
    id: crypto.randomUUID(), type: 'passphrase', label: 'pw', createdAt: 0, kek: await kekFromPassphrase(pass, kdf), kdf,
  };
}

/** a passphrase-based UnlockProvider (stands in for the passphrase-prompt UI). */
function passphraseUnlock(pass: string): UnlockProvider {
  return async (record: VaultRecord) => {
    const factor = record.factors[0];
    return { factorId: factor.id, kek: await kekFromPassphrase(pass, factor.kdf as Argon2idKdf) };
  };
}

async function seededStore(pass = 'pw') {
  const record = await createVault(MNEMONIC, await passphraseEnrollment(pass), 1);
  return createInMemoryVaultStore(record);
}

describe('createInlineSdkAccount (SDK adapter)', () => {
  it('exposes the delegated-account surface (address + sign methods)', async () => {
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore(), unlock: passphraseUnlock('pw'),
    });
    expect(acc.address).toBe(GOLDEN0);
    expect(typeof acc.signTransaction).toBe('function');
    expect(typeof acc.signMessage).toBe('function');
  });

  it('loads the vault from the store and signs with the correct key', async () => {
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore(), unlock: passphraseUnlock('pw'),
    });
    const msg = 'sign via the sdk adapter';
    const viaAdapter = await acc.signMessage(msg);
    const viaDirect = await deriveSigner(MNEMONIC, 0).signMessage(msg);
    // ed25519 signatures are deterministic → identical iff the same private key was used
    expect(Array.from(viaAdapter)).toEqual(Array.from(viaDirect));
  });

  it('runs USER VERIFICATION on every signature (delegates the no-cache guarantee)', async () => {
    const unlock = vi.fn(passphraseUnlock('pw'));
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore(), unlock,
    });
    await acc.signMessage('a');
    await acc.signMessage('b');
    expect(unlock).toHaveBeenCalledTimes(2); // UV per signature, never cached
  });

  it('reloads the vault from the store on every signature (fresh, not cached)', async () => {
    const store = await seededStore();
    const load = vi.spyOn(store, 'load');
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store, unlock: passphraseUnlock('pw'),
    });
    await acc.signMessage('a');
    await acc.signMessage('b');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('throws a clear error when no vault exists on the device', async () => {
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: createInMemoryVaultStore(null), unlock: passphraseUnlock('pw'),
    });
    await expect(acc.signMessage('x')).rejects.toThrow(/no vault/i);
  });

  it('rejects (never signs) when the passphrase is wrong', async () => {
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore('right'), unlock: passphraseUnlock('wrong'),
    });
    await expect(acc.signMessage('x')).rejects.toThrow();
  });

  it('REFUSES to sign when the derived key does not match the advertised address', async () => {
    // Store holds MNEMONIC's vault (derives GOLDEN0 at index 0), but the account
    // was installed advertising GOLDEN0 while asking to sign under index 1 — a
    // stand-in for a vault swap / mismatched (address,index). Must never sign.
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 1, store: await seededStore(), unlock: passphraseUnlock('pw'),
    });
    await expect(acc.signMessage('x')).rejects.toThrow(/does not match the expected account address/i);
  });

  it('binds the unlock ceremony to the exact payload being signed (WYSIWYS)', async () => {
    const unlock = vi.fn(passphraseUnlock('pw'));
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore(), unlock,
    });
    await acc.signMessage('hello world');
    expect(unlock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'message', payload: 'hello world' }),
      undefined,
    );
  });

  it('signTransaction runs UV bound to the transaction payload + network', async () => {
    const unlock = vi.fn(passphraseUnlock('pw'));
    // index 1 vs advertised GOLDEN0 → the address-binding check throws AFTER unlock,
    // letting us assert the SigningContext without a fully-valid signable tx.
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 1, store: await seededStore(), unlock,
    });
    await expect(
      acc.signTransaction('tx_unsignedplaceholder' as never, { networkId: 'ae_test' }),
    ).rejects.toThrow();
    expect(unlock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'transaction', payload: 'tx_unsignedplaceholder', networkId: 'ae_test' }),
      undefined,
    );
  });

  it('exposes the rest of the AccountBase surface as labelled throwers', async () => {
    const acc = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore(), unlock: passphraseUnlock('pw'),
    });
    await expect(acc.unsafeSign()).rejects.toThrow(/not supported/i);
    await expect(acc.sign()).rejects.toThrow(/not supported/i);
    await expect(acc.signTypedData()).rejects.toThrow(/not supported/i);
    await expect(acc.signDelegation()).rejects.toThrow(/not supported/i);
  });
});

describe('createInlineSdkAccount — a transaction the account cannot pay for', () => {
  const call = buildTx({
    tag: Tag.ContractCallTx,
    callerId: GOLDEN0,
    contractId: encode(decode(GOLDEN0), Encoding.ContractAddress),
    abiVersion: 3,
    gasLimit: 5_000,
    nonce: 1,
    callData: encode(new Uint8Array([0]), Encoding.ContractBytearray),
  });
  const cost = getExecutionCost(call);
  const getAccountByPubkey = vi.fn<Node['getAccountByPubkey']>();
  const onNode = { getAccountByPubkey } as unknown as Node;
  const options = { onNode, networkId: 'ae_uat', checkBalanceBeforeSigning: true };

  beforeEach(() => { getAccountByPubkey.mockReset(); });

  async function inlineAccount() {
    const unlock = vi.fn(passphraseUnlock('pw'));
    const account = createInlineSdkAccount({
      address: GOLDEN0, index: 0, store: await seededStore(), unlock,
    });
    return { account, unlock };
  }

  it('refuses with the SDK error before the unlock prompt opens', async () => {
    getAccountByPubkey.mockResolvedValue({ id: GOLDEN0, balance: cost - 1n, nonce: 0 });
    const { account, unlock } = await inlineAccount();

    const signing = account.signTransaction(call, options);

    await expect(signing).rejects.toBeInstanceOf(InvalidTxError);
    await expect(signing).rejects.toMatchObject({
      validation: [expect.objectContaining({
        key: 'InsufficientBalance',
        message: `Account balance ${cost - 1n} is not enough to execute the transaction that costs ${cost}`,
      })],
      transaction: call,
    });
    expect(getAccountByPubkey).toHaveBeenCalledWith(GOLDEN0);
    expect(getAccountByPubkey).toHaveBeenCalledOnce();
    expect(unlock).not.toHaveBeenCalled();
  });

  it('opens the prompt when the caller can cover the cost', async () => {
    getAccountByPubkey.mockResolvedValue({ id: GOLDEN0, balance: cost, nonce: 0 });
    const { account, unlock } = await inlineAccount();

    await expect(account.signTransaction(call, options)).resolves.toMatch(/^tx_/);
    expect(unlock).toHaveBeenCalledOnce();
  });

  it('opens the prompt if the balance read fails', async () => {
    getAccountByPubkey.mockRejectedValue(new Error('Node unavailable'));
    const { account, unlock } = await inlineAccount();

    await expect(account.signTransaction(call, options)).resolves.toMatch(/^tx_/);
    expect(unlock).toHaveBeenCalledOnce();
  });

  it('opens the prompt after two seconds if the node never responds', async () => {
    getAccountByPubkey.mockImplementation(() => new Promise(() => {}));
    const { account, unlock } = await inlineAccount();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const signing = account.signTransaction(call, options);
      expect(unlock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(signing).resolves.toMatch(/^tx_/);
      expect(unlock).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['an ordinary SDK call', { checkBalanceBeforeSigning: undefined }],
    ['a sponsored inner transaction', { innerTx: true }],
    ['a direct call with no node', { onNode: undefined }],
  ])('signs %s without checking the signer balance', async (_, overrides) => {
    const { account, unlock } = await inlineAccount();

    const signing = account.signTransaction(call, { ...options, ...overrides });
    await expect(signing).resolves.toMatch(/^tx_/);
    expect(unlock).toHaveBeenCalledOnce();
    expect(getAccountByPubkey).not.toHaveBeenCalled();
  });
});
