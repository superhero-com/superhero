// @vitest-environment node
//
// Uses the SDK's mnemonic account (tweetnacl) + real signature verification,
// which need Node's typed arrays — jsdom's break tweetnacl's Uint8Array check.
import {
  beforeAll, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { Buffer } from 'buffer';
import { ApiError } from '@/api/generated/core/ApiError';
import { OpenAPI } from '@/api/generated/core/OpenAPI';
import { verifyEvent } from 'nostr-tools/pure';
import { verifyMessageSignature, type Encoded } from '@aeternity/aepp-sdk';
import { mnemonicToSeedSync } from '@scure/bip39';

import { deriveSigner, deriveAccount } from '@/features/wallet/derivation';
import { deriveKeysFromSeed } from '@/features/chat/nostr/crypto';
import { createDerivedNostrIdentity } from '@/features/chat/identity/derived-identity';
import { type AddressLinkIntent, buildAddressLinkMessage } from '@/utils/addressLinkMessage';

const claim = vi.fn();
const submit = vi.fn();
const getAccount = vi.fn();

vi.mock('@/api/generated', () => ({
  NostrLinkService: {
    nostrLinkControllerClaim: (...a: unknown[]) => claim(...a),
    nostrLinkControllerSubmit: (...a: unknown[]) => submit(...a),
  },
  AccountsService: {
    getAccount: (...a: unknown[]) => getAccount(...a),
  },
}));

// Imported AFTER the mock so link-flow binds to the stubbed service.
// eslint-disable-next-line import/first
import { linkNostrIdentity, fetchNostrLink } from '../link-flow';
// eslint-disable-next-line import/first
import { rememberNostrSubmission } from '../storage';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const SEED = mnemonicToSeedSync(MNEMONIC);

// Node reports the machine's locale; these tests read the English messages.
beforeAll(() => changeLanguage('en'));

beforeEach(() => {
  claim.mockReset();
  submit.mockReset();
  getAccount.mockReset();
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  OpenAPI.BASE = 'https://api.example.test';
});

const ACCOUNT = deriveSigner(MNEMONIC, 0);
/** The wallet's address-link channel: it signs the link message the intent stands for. */
const walletSigning = () => vi.fn(async (intent: AddressLinkIntent) => (
  Buffer.from(await ACCOUNT.signMessage(buildAddressLinkMessage(intent))).toString('hex')
));

describe('linkNostrIdentity — claim → AE-sign → nostr-proof → submit', () => {
  const { address } = deriveAccount(MNEMONIC, 0);
  const keys = deriveKeysFromSeed(SEED, 0);
  const ownLink = (nonce: number) => `link:${address}:nostr:${keys.npub}:${nonce}`;

  it('signs the link with both keys and submits a valid proof + AE signature', async () => {
    const identity = createDerivedNostrIdentity(keys);
    claim.mockResolvedValue({ message: ownLink(3), nonce: 3, value: keys.npub });
    submit.mockResolvedValue({ txHash: 'th_test' });

    const result = await linkNostrIdentity({
      address, npub: keys.npub, identity, signAddressLink: walletSigning(),
    });

    // Claim asked for the right link.
    expect(claim).toHaveBeenCalledWith({ requestBody: { address, value: keys.npub } });

    // Submit payload is well-formed and cryptographically sound.
    const body = submit.mock.calls[0][0].requestBody;
    expect(body).toMatchObject({ address, value: keys.npub, nonce: 3 });
    expect(body.signature).toBe(Buffer.from(await ACCOUNT.signMessage(ownLink(3))).toString('hex'));
    expect(
      verifyMessageSignature(
        ownLink(3),
        Buffer.from(body.signature, 'hex'),
        address as Encoded.AccountAddress,
      ),
    ).toBe(true);

    const event = JSON.parse(body.nostr_event);
    expect(event.kind).toBe(22242);
    expect(event.content).toBe(ownLink(3));
    expect(event.pubkey).toBe(keys.publicKey);
    expect(verifyEvent(event)).toBe(true);

    expect(result).toEqual({ txHash: 'th_test' });
  });

  it('signs only its own link, whatever message and value the claim carries', async () => {
    const identity = createDerivedNostrIdentity(keys);
    const signAddressLink = walletSigning();
    claim.mockResolvedValue({
      message: 'link:ak_attacker:nostr:npub1attacker:3', nonce: 3, value: 'npub1attacker',
    });
    submit.mockResolvedValue({ txHash: 'th_test' });

    await linkNostrIdentity({
      address, npub: keys.npub, identity, signAddressLink,
    });

    expect(signAddressLink.mock.calls[0][0]).toEqual({
      action: 'link', principal: address, provider: 'nostr', value: keys.npub, nonce: 3,
    });
    const body = submit.mock.calls[0][0].requestBody;
    expect(body).toMatchObject({ address, value: keys.npub, nonce: 3 });
    expect(JSON.parse(body.nostr_event).content).toBe(ownLink(3));
  });

  it('signs nothing with either key when the claim nonce is no number the contract prints', async () => {
    const identity = createDerivedNostrIdentity(keys);
    const signEvent = vi.spyOn(identity, 'signEvent');
    const signAddressLink = walletSigning();
    claim.mockResolvedValue({ message: ownLink(3), nonce: '3', value: keys.npub });

    await expect(
      linkNostrIdentity({
        address, npub: keys.npub, identity, signAddressLink,
      }),
    ).rejects.toThrow('This link request was not signed because it was unexpected.');
    expect(signAddressLink).not.toHaveBeenCalled();
    expect(signEvent).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('surfaces the backend error message on submit failure', async () => {
    claim.mockResolvedValue({ message: ownLink(0), nonce: 0, value: keys.npub });
    submit.mockRejectedValue(new Error('INVALID_NONCE'));

    const identity = createDerivedNostrIdentity(keys);

    await expect(
      linkNostrIdentity({
        address, npub: keys.npub, identity, signAddressLink: walletSigning(),
      }),
    ).rejects.toThrow('INVALID_NONCE');
  });
});

describe('fetchNostrLink', () => {
  it.each([
    new Error('offline'),
    new ApiError({ method: 'GET', url: '/api/accounts/ak_x' }, {
      url: '', ok: false, status: 503, statusText: 'Unavailable', body: {},
    }, 'Unavailable'),
  ])('does not classify lookup failures as unlinked: %s', async (error) => {
    getAccount.mockRejectedValue(error);
    await expect(fetchNostrLink('ak_x')).rejects.toBe(error);
  });

  it('keeps a successful submission across reloads until the account index catches up', async () => {
    const { address } = deriveAccount(MNEMONIC, 0);
    const keys = deriveKeysFromSeed(SEED, 0);
    claim.mockResolvedValue({ message: `link:${address}:nostr:${keys.npub}:0`, nonce: 0, value: keys.npub });
    submit.mockResolvedValue({ txHash: 'th_test' });
    await linkNostrIdentity({
      address,
      npub: keys.npub,
      identity: createDerivedNostrIdentity(keys),
      signAddressLink: walletSigning(),
    });
    // A fresh module has no in-memory link state, like a full browser reload.
    vi.resetModules();
    const reloaded = await import('../link-flow');
    const { OpenAPI: reloadedConfig } = await import('@/api/generated/core/OpenAPI');
    reloadedConfig.BASE = OpenAPI.BASE;
    getAccount.mockResolvedValue({ links: {} });
    expect(await reloaded.fetchNostrLink(address)).toBe(keys.npub);
    expect(getAccount).toHaveBeenCalledWith({ address });
    expect(await reloaded.fetchNostrLink('ak_other')).toBeNull();
    reloadedConfig.BASE = 'https://testnet.example.test';
    expect(await reloaded.fetchNostrLink(address)).toBeNull();
    reloadedConfig.BASE = OpenAPI.BASE;
    // Slow indexing must not offer registration again: the receipt still counts.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60_000);
    expect(await reloaded.fetchNostrLink(address)).toBe(keys.npub);
    clock.mockRestore();
    getAccount.mockResolvedValue({ links: { nostr: 'npub1server' } });
    expect(await reloaded.fetchNostrLink(address)).toBe('npub1server');
    // After server confirmation an unlink must not resurrect the old receipt.
    getAccount.mockResolvedValue({ links: {} });
    expect(await reloaded.fetchNostrLink(address)).toBeNull();
  });

  it('trusts the API again once a receipt is a day old', async () => {
    rememberNostrSubmission(OpenAPI.BASE, 'ak_x', 'npub1receipt', 'th_receipt');
    getAccount.mockResolvedValue({ links: {} });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 60 * 60_000);
    expect(await fetchNostrLink('ak_x')).toBeNull();
    clock.mockRestore();
    // Dropped, not just skipped.
    expect(await fetchNostrLink('ak_x')).toBeNull();
  });

  it('returns the linked npub when present', async () => {
    getAccount.mockResolvedValue({ links: { nostr: 'npub1linked' } });
    expect(await fetchNostrLink('ak_x')).toBe('npub1linked');
  });

  it('returns null when the account has no nostr link', async () => {
    getAccount.mockResolvedValue({ links: {} });
    expect(await fetchNostrLink('ak_x')).toBeNull();
  });

  it('treats an HTTP 404 as not linked', async () => {
    getAccount.mockRejectedValue(new ApiError({ method: 'GET', url: '/api/accounts/ak_x' }, {
      url: '', ok: false, status: 404, statusText: 'Not Found', body: {},
    }, 'Not Found'));
    expect(await fetchNostrLink('ak_x')).toBeNull();
  });
});
