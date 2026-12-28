import { describe, expect, it } from 'vitest';
import type { StoredChatKey } from '@/features/chat/identity/chat-key-store';
import { listBrowserAccounts } from '../browser-accounts';
import { chatIdentity } from '../chat-identity';

const stored: StoredChatKey = {
  address: 'ak_ext', ncryptsec: 'ncryptsec1qqq', npub: 'npub1here', origin: 'created', createdAt: 1,
};
const outside = {
  onDevice: false, linked: 'npub1here', failed: false, stored, derived: null, seed: undefined,
};
const device = {
  ...outside, onDevice: true, linked: 'npub1derived', stored: undefined, derived: 'npub1derived', seed: 'passkey' as const,
};

describe('the note next to a chat key', () => {
  it.each([
    ['created in chat', outside, undefined],
    ['imported', { ...outside, stored: { ...stored, origin: 'imported' as const } }, 'imported'],
    ['saved, before the link is checked', { ...outside, linked: undefined }, undefined],
    ['saved but not linked', { ...outside, linked: null }, 'unfinished'],
    ['linked to a key that is not here', { ...outside, stored: null }, 'importNeeded'],
    ['linked to another key than the saved one', { ...outside, linked: 'npub1other' }, 'importNeeded'],
    ['a passkey wallet', device, 'passkey'],
    ['a recovery phrase wallet', { ...device, seed: 'phrase' as const }, 'phrase'],
    ['a wallet of unknown make', { ...device, seed: 'unknown' as const }, undefined],
    ['a wallet not unlocked here yet', { ...device, derived: null }, undefined],
    ['a wallet linked to a key it does not derive', { ...device, linked: 'npub1other' }, 'otherKey'],
  ])('%s', (_, input, note) => {
    expect(chatIdentity(input)).toEqual({ state: 'known', npub: input.linked ?? 'npub1here', note });
  });

  it.each([
    ['no chat account', { ...outside, linked: null, stored: null }, 'none'],
    ['not checked yet', { ...outside, linked: undefined, stored: null }, 'checking'],
    ['the check failed', {
      ...outside, linked: undefined, stored: null, failed: true,
    }, 'failed'],
    ['the saved key is not read yet', { ...outside, stored: undefined }, 'checking'],
  ])('%s', (_, input, state) => {
    expect(chatIdentity(input)).toEqual({ state });
  });
});

it('lists each account of this browser once, by the wallet that signs for it', () => {
  expect(listBrowserAccounts({
    manifest: {
      accounts: [{ index: 0, address: 'ak_device', label: 'Account 1' }], activeAddress: 'ak_device',
    },
    active: { address: 'ak_device' },
    left: { address: 'ak_ext', walletInfo: { type: 'extension' } },
    chatKeys: ['ak_ext', 'ak_app'],
  })).toEqual([
    { address: 'ak_device', kind: 'device' },
    { address: 'ak_ext', kind: 'extension' },
    { address: 'ak_app', kind: 'external' },
  ]);
});
