import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { readPostLike } from '../timelineLikes';

const request = vi.hoisted(() => vi.fn());
vi.mock('../generated/core/request', () => ({ request }));
vi.mock('@/config', () => ({
  API_BASE_URL: 'https://example.org',
  CONFIG: { NETWORK: 'ae_mainnet', TIMELINE_LIKES_CONTRACT: 'ct_likes' },
}));

const row = (id: string) => ({ id, count: 5, liked: false });
const result = {
  network: 'ae_mainnet', contract: 'ct_likes', wallet: null, posts: [row('42_v3')],
};

describe('timeline like reads', () => {
  beforeEach(() => { request.mockReset(); });

  it('only supplies the built-in deployment on mainnet', async () => {
    const { NETWORKS } = await vi.importActual<typeof import('@/config')>('@/config');
    expect(NETWORKS.ae_mainnet.TIMELINE_LIKES_CONTRACT).toBe('ct_SvvMLP9zU9bCcwjWAG1JnwnzePDbC33fba21hVAQfv5yzy8QF');
    expect(NETWORKS.ae_uat.TIMELINE_LIKES_CONTRACT).toBeUndefined();
  });

  it('groups repeated cards by viewer and splits at 50 without changing IDs', async () => {
    request.mockImplementation(async (_, { query }) => ({
      ...result,
      wallet: query.wallet ?? null,
      posts: query.ids.split(',').map(row).reverse(),
    }));
    const ids = Array.from({ length: 51 }, (_, i) => `${i}_v3`);
    const page = await Promise.all([...ids, '2_v3'].map((id) => readPostLike(id, 'ak_a'))
      .concat(readPostLike('Ab12_v4', 'ak_b'), readPostLike('2_v3')));
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls[0][1].query.ids.split(',')).toEqual(ids.slice(0, 50));
    expect(page.map((item) => item.id)).toEqual([...ids, '2_v3', 'Ab12_v4', '2_v3']);
  });

  it.each(['', '42', '42_v0', 'token-created:45', 'x'.repeat(126).concat('_v3')])('excludes non-contract id %s', async (id) => {
    await expect(readPostLike(id)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { network: 'ae_uat' }, { contract: 'ct_other' }, { wallet: 'ak_other' },
    { posts: [row('42_v2')] }, { posts: [{ ...row('42_v3'), count: -1 }] },
    { posts: [{ ...row('42_v3'), liked: true }] },
  ])('rejects mismatched identity or invalid data %o', async (invalid) => {
    request.mockResolvedValueOnce({ ...result, ...invalid });
    await expect(readPostLike('42_v3')).rejects.toThrow();
  });
});
