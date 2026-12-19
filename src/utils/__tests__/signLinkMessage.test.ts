// @vitest-environment node
//
// Signs with the SDK's mnemonic account (tweetnacl), whose Uint8Array check
// jsdom's typed arrays break.
import { Buffer } from 'buffer';
import {
  beforeAll, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import type { AddressLinkSignRequest } from '@/atoms/txQueueAtoms';
import { deriveAccount, deriveSigner } from '@/features/wallet/derivation';
import type { AddressLinkIntent } from '@/utils/addressLinkMessage';
import { normalizeLinkSignature, signAndVerifyAddressLink } from '@/utils/signLinkMessage';

// Node reports the machine's locale; these tests read the English messages.
beforeAll(() => changeLanguage('en'));

describe('normalizeLinkSignature', () => {
  it('normalizes hex strings with 0x prefix', () => {
    expect(normalizeLinkSignature('0xAbCd')).toBe('abcd');
  });

  it('normalizes byte arrays', () => {
    expect(normalizeLinkSignature(new Uint8Array([0xab, 0xcd]))).toBe('abcd');
  });

  it('unwraps nested signature objects', () => {
    expect(normalizeLinkSignature({ raw: '0xef01' })).toBe('ef01');
    expect(normalizeLinkSignature({ value: new Uint8Array([0x12, 0x34]) })).toBe('1234');
  });

  it('rejects unsupported signature shapes', () => {
    expect(() => normalizeLinkSignature({ unexpected: true })).toThrow(
      'Wallet did not return a valid signature',
    );
  });
});

describe('signAndVerifyAddressLink', () => {
  const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
    + 'abandon abandon abandon about';
  const { address } = deriveAccount(MNEMONIC, 0);
  const account = deriveSigner(MNEMONIC, 0);
  const intent: AddressLinkIntent = {
    action: 'link', principal: address, provider: 'bio', value: 'hello', nonce: 3,
  };
  const request: AddressLinkSignRequest = {
    type: 'address-link-bio-submit', address, value: 'hello', nonce: 3, verification_token: 'token',
  };
  /** A wallet that signs whatever text it is given for the intent. */
  const walletSigning = (text: string) => vi.fn(
    async () => Buffer.from(await account.signMessage(text)).toString('hex'),
  );

  it('returns the wallet signature over the link message, with the request handed on', async () => {
    const message = `link:${address}:bio:hello:3`;
    const signAddressLink = walletSigning(message);
    const expectedSignature = Buffer.from(await account.signMessage(message)).toString('hex');

    const signature = await signAndVerifyAddressLink(address, signAddressLink, intent, request);

    expect(signature).toBe(expectedSignature);
    expect(signAddressLink).toHaveBeenCalledExactlyOnceWith(intent, { request });
  });

  it('refuses a signature over any other text', async () => {
    const signAddressLink = walletSigning(`link:${address}:bio:hello:4`);

    await expect(signAndVerifyAddressLink(address, signAddressLink, intent))
      .rejects.toThrow('Wallet signature verification failed locally');
  });

  it('asks the wallet for nothing when the intent is invalid', async () => {
    const signAddressLink = walletSigning('anything');

    await expect(signAndVerifyAddressLink(address, signAddressLink, { ...intent, nonce: -1 }))
      .rejects.toThrow('This link request was not signed because it was unexpected.');
    expect(signAddressLink).not.toHaveBeenCalled();
  });
});
