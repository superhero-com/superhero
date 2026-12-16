// @vitest-environment node
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';

import { SocialGraphConnectionsService } from '@/api/socialGraphConnections';

import { createChainReader, listMutualFollows, mapMutualFollows } from '../social-graph';

const address = 'ak_111111';
const friend = 'ak_222222';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('listMutualFollows', () => {
  it('asks for full pages and passes the cursor on', async () => {
    const list = vi.spyOn(SocialGraphConnectionsService, 'listSocialGraphMutual')
      .mockResolvedValue({ items: [], next_cursor: null } as never);
    await listMutualFollows(address);
    await listMutualFollows(address, 'opaque');
    expect(list.mock.calls.map(([params]) => params)).toEqual([
      { address, cursor: undefined, limit: 100 },
      { address, cursor: 'opaque', limit: 100 },
    ]);
  });

  it('fails when the API does', async () => {
    vi.spyOn(SocialGraphConnectionsService, 'listSocialGraphMutual')
      .mockRejectedValue(new Error('Contract not configured.'));
    await expect(listMutualFollows(address)).rejects.toThrow('Contract not configured.');
  });
});

describe('mapMutualFollows', () => {
  it('maps rows and skips those without an address', () => {
    expect(
      mapMutualFollows({
        items: [
          { address: friend, public_name: 'bob.chain', nostr_pubkey: 'npub1x' },
          { address: 'ak_333333', public_name: 7 },
          { address: 42 },
          null,
        ],
        next_cursor: 'next',
      }),
    ).toEqual({
      items: [
        { address: friend, publicName: 'bob.chain', nostrPubkey: 'npub1x' },
        { address: 'ak_333333', publicName: null, nostrPubkey: null },
      ],
      nextCursor: 'next',
    });
  });

  it('ends on an empty cursor and rejects a page without items', () => {
    expect(mapMutualFollows({ items: [], next_cursor: '' }).nextCursor).toBeNull();
    expect(() => mapMutualFollows({ next_cursor: null })).toThrow('Invalid mutual follows page');
  });
});

describe('createChainReader', () => {
  it('decodes both contract reads and retries a failed init', async () => {
    let attempts = 0;
    const initContract = async ({ address: contract }: { aci: unknown; address: string }) => {
      attempts += 1;
      if (attempts === 1) throw new Error('node down');
      return contract === 'ct_social'
        ? {
          get_relationship: async () => ({
            decodedResult: {
              a_follows_b: true,
              b_follows_a: true,
              a_blocked_b: false,
              b_blocked_a: true,
            },
          }),
        }
        : {
          get_link: async (_: string, provider: string) => ({
            decodedResult: provider === 'nostr' ? 'npub1x' : undefined,
          }),
        };
    };
    const reader = createChainReader(initContract, {
      social: 'ct_social',
      addressLink: 'ct_links',
    });
    await expect(reader.relationship(address, friend)).rejects.toThrow('node down');
    expect(await reader.relationship(address, friend)).toEqual({
      viewerFollowsTarget: true,
      targetFollowsViewer: true,
      viewerBlockedTarget: false,
      targetBlockedViewer: true,
    });
    expect(await reader.nostrLink(friend)).toBe('npub1x');
    expect(attempts).toBe(3);
  });

  it('counts the contract retired once it names a successor, freezes or imports', async () => {
    let lifecycle: unknown;
    const reader = createChainReader(
      async () => ({ get_lifecycle: async () => ({ decodedResult: lifecycle }) }),
      { social: 'ct_social', addressLink: 'ct_links' },
    );
    const retired = async (value: unknown) => {
      lifecycle = value;
      return reader.retired();
    };
    expect(await retired([undefined, 0n, false, false])).toBe(false);
    expect(await retired([undefined, 900_000n, false, false])).toBe(false);
    expect(await retired(['ak_successor', 0n, false, false])).toBe(true);
    expect(await retired([undefined, 900_000n, true, false])).toBe(true);
    expect(await retired([undefined, 0n, false, true])).toBe(true);
    await expect(retired({ frozen: false })).rejects.toThrow('Invalid lifecycle');
  });

  it('reads a missing link as none', async () => {
    const reader = createChainReader(
      async () => ({ get_link: async () => ({ decodedResult: undefined }) }),
      { social: 'ct_social', addressLink: 'ct_links' },
    );
    expect(await reader.nostrLink(friend)).toBeNull();
  });
});
