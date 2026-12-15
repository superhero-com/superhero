import { describe, expect, it } from 'vitest';
import {
  type AddressLinkIntent,
  buildAddressLinkMessage,
  isAddressLinkMessage,
} from '@/utils/addressLinkMessage';

const ADDRESS = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';
const INVALID = 'This link request was not signed because it was unexpected.';
const link = {
  action: 'link', principal: ADDRESS, provider: 'nostr', value: 'npub1abc', nonce: 7,
} as const;

describe('buildAddressLinkMessage', () => {
  it('builds the text the AddressLink contract verifies', () => {
    expect(buildAddressLinkMessage(link)).toBe(`link:${ADDRESS}:nostr:npub1abc:7`);
    expect(buildAddressLinkMessage({
      action: 'unlink', principal: 'hero.chain', provider: 'prefaens', nonce: 0,
    })).toBe('unlink:hero.chain:prefaens:0');
  });

  it.each<[string, Record<string, unknown>]>([
    ['a nonce sent as text', { nonce: '7' }],
    ['a negative nonce', { nonce: -1 }],
    ['a fractional nonce', { nonce: 0.5 }],
    ['a nonce past the safe integers', { nonce: 2 ** 53 }],
    ['a value with a colon, which would shift the parts', { value: 'npub1abc:evil' }],
    ['an empty value', { value: '' }],
    ['a missing principal', { principal: undefined }],
    ['a did principal', { principal: `did:ae:${ADDRESS}` }],
    ['an empty provider', { provider: '' }],
    ['an unknown action', { action: 'transfer' }],
  ])('refuses %s', (_, change) => {
    expect(() => buildAddressLinkMessage({ ...link, ...change } as AddressLinkIntent))
      .toThrow(INVALID);
  });
});

describe('isAddressLinkMessage', () => {
  it.each([
    `link:${ADDRESS}:nostr:npub1abc:7`,
    `unlink:${ADDRESS}:x:0`,
    ` link:${ADDRESS}:nostr:npub1abc:7`,
    `\uFEFFunlink:${ADDRESS}:x:0`,
  ])('flags %j', (message) => {
    expect(isAddressLinkMessage(message)).toBe(true);
  });

  it.each([
    `profile_chain_name_claim:${ADDRESS}:abc:123`,
    `Superhero profile images\nAddress: ${ADDRESS}`,
    `linked:${ADDRESS}`,
  ])('lets %j through', (message) => {
    expect(isAddressLinkMessage(message)).toBe(false);
  });
});
