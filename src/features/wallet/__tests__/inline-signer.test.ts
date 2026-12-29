// @vitest-environment node
import {
  describe, expect, it, vi,
} from 'vitest';
import {
  buildTx, hash, Tag, verifyMessageSignature,
} from '@aeternity/aepp-sdk';
import { createInlineWalletSigner, type UnlockProvider } from '../inline-signer';
import { deriveAccount, deriveSigner } from '../derivation';
import { createVault, type FactorEnrollment, type VaultRecord } from '../vault-record';
import { kekFromPassphrase, type Argon2idKdf } from '../factors';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const GOLDEN0 = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

async function passphraseEnrollment(pass: string): Promise<FactorEnrollment> {
  const kdf: Argon2idKdf = {
    alg: 'argon2id', salt: b64(crypto.getRandomValues(new Uint8Array(16))), m: 256, t: 1, p: 1,
  };
  return {
    id: crypto.randomUUID(), type: 'passphrase', label: 'pw', createdAt: 0, kdf, kek: await kekFromPassphrase(pass, kdf),
  };
}

/** a passphrase-based UnlockProvider (stands in for the passphrase-prompt UI). */
function passphraseUnlock(pass: string): UnlockProvider {
  return async (record: VaultRecord) => {
    const factor = record.factors[0];
    return { factorId: factor.id, kek: await kekFromPassphrase(pass, factor.kdf as Argon2idKdf) };
  };
}

describe('InlineWalletSigner (P4 core)', () => {
  it('shows the same sponsorship domain that the actual signature uses', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const unlock = vi.fn(passphraseUnlock('pw'));
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock,
    });
    const tx = buildTx({
      tag: Tag.SpendTx, senderId: GOLDEN0, recipientId: GOLDEN0, amount: 0, nonce: 1,
    });
    const raw = await signer.signTransaction(tx, { networkId: 'ae_uat', innerTx: true });
    expect(raw).toBe(await deriveSigner(MNEMONIC, 0).signTransaction(tx, { networkId: 'ae_uat', innerTx: true }));
    expect(unlock.mock.calls[0][1]).toMatchObject({
      kind: 'transaction', innerTx: true, networkId: 'ae_uat', payload: tx,
    });
    await signer.signTransaction(tx, { networkId: 'ae_uat' });
    expect(unlock.mock.calls[1][1]).not.toHaveProperty('innerTx');
    expect(unlock).toHaveBeenCalledTimes(2);
  });
  it('signs a post and its payment with one confirmation that shows both', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const unlock = vi.fn(passphraseUnlock('pw'));
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock,
    });
    const payment = buildTx({
      tag: Tag.SpendTx, senderId: GOLDEN0, recipientId: GOLDEN0, amount: 5, nonce: 1,
    });
    const post = { content: 'Hello', media: ['one', 'two'], publishAt: 1 };
    const signed = await signer.signScheduledPost(post, payment, 'ae_uat');

    expect(unlock).toHaveBeenCalledOnce();
    expect(unlock.mock.calls[0][1]).toEqual({
      kind: 'scheduled-post', payload: payment, networkId: 'ae_uat', post,
    });
    expect(signed.payment).toBe(await deriveSigner(MNEMONIC, 0).signTransaction(payment, { networkId: 'ae_uat' }));
    // What the contract checks: the hash of the text and media, as bytes.
    expect(verifyMessageSignature(hash('Helloonetwo') as unknown as string, signed.signature, GOLDEN0)).toBe(true);

    const changed = await signer.signScheduledPost({ ...post, content: 'Changed' });
    expect(changed.payment).toBeUndefined();
    expect(unlock.mock.calls[1][1]).toMatchObject({ payload: '' });
  });
  it('signs neither the post nor the payment when the user declines', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock: async () => { throw new Error('Cancelled'); },
    });
    await expect(signer.signScheduledPost({ content: 'Hello', media: [], publishAt: 1 }))
      .rejects.toThrow('Cancelled');
  });
  it('derives the correct address (index 0 golden vector)', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock: passphraseUnlock('pw'),
    });
    expect(signer.address).toBe(GOLDEN0);
  });

  it('signs a message with the SAME key as direct derivation (proves the unlock→derive path)', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock: passphraseUnlock('pw'),
    });

    const msg = 'sign me — superhero inline wallet';
    const viaSigner = await signer.signMessage(msg);
    const viaDirect = await deriveSigner(MNEMONIC, 0).signMessage(msg);
    // ed25519 signatures are deterministic → identical iff the same private key was used
    expect(Array.from(viaSigner)).toEqual(Array.from(viaDirect));
  });

  it('runs USER VERIFICATION on EVERY signature (no cached unlock)', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const unlock = vi.fn(passphraseUnlock('pw'));
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock,
    });

    await signer.signMessage('one');
    await signer.signMessage('two');
    await signer.signMessage('three');
    expect(unlock).toHaveBeenCalledTimes(3); // UV-per-signature, never cached
  });

  it('a WRONG passphrase (failed UV/unwrap) makes signing reject — never signs with a bad key', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('right'), 1);
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock: passphraseUnlock('wrong'),
    });
    await expect(signer.signMessage('x')).rejects.toThrow();
  });

  it('a different index yields a different signing address than index 0', async () => {
    // sanity: the signer honors its index (index 1 != index 0 golden address)
    expect(deriveAccount(MNEMONIC, 1).address).not.toBe(GOLDEN0);
  });

  it('REFUSES to sign when the derived key does not match the advertised address', async () => {
    // advertise GOLDEN0 but derive index 1 → address mismatch → must throw, never sign
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 1, record, unlock: passphraseUnlock('pw'),
    });
    await expect(signer.signMessage('x')).rejects.toThrow(/does not match the expected account address/i);
  });

  it('binds user-verification to the payload (passes SigningContext to the provider)', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const unlock = vi.fn(passphraseUnlock('pw'));
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock,
    });
    await signer.signMessage('confirm me');
    expect(unlock).toHaveBeenCalledWith(
      record,
      expect.objectContaining({ kind: 'message', payload: 'confirm me' }),
      undefined,
    );
  });

  it('lets the caller withdraw the confirmation it is waiting on', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const unlock = vi.fn(passphraseUnlock('pw'));
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock,
    });
    const tx = buildTx({
      tag: Tag.SpendTx, senderId: GOLDEN0, recipientId: GOLDEN0, amount: 0, nonce: 1,
    });
    const { signal } = new AbortController();
    await signer.signTransaction(tx, { networkId: 'ae_uat', signal });
    expect(unlock.mock.calls[0][2]).toBe(signal);
  });

  it('signs nothing once the caller gives up while the vault decrypts', async () => {
    const record = await createVault(MNEMONIC, await passphraseEnrollment('pw'), 1);
    const signer = createInlineWalletSigner({
      address: GOLDEN0, index: 0, record, unlock: passphraseUnlock('pw'),
    });
    const tx = buildTx({
      tag: Tag.SpendTx, senderId: GOLDEN0, recipientId: GOLDEN0, amount: 0, nonce: 1,
    });
    const caller = new AbortController();
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    const decrypting = vi.spyOn(crypto.subtle, 'decrypt').mockImplementation((...args) => {
      caller.abort(new Error('Trade cancelled'));
      return decrypt(...args);
    });
    try {
      await expect(signer.signTransaction(tx, { networkId: 'ae_uat', signal: caller.signal }))
        .rejects.toThrow('Trade cancelled');
      expect(decrypting).toHaveBeenCalled();
    } finally {
      decrypting.mockRestore();
    }
  });
});
