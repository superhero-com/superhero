import {
  describe, expect, it, vi,
} from 'vitest';
import { DexService, type PairDto, type PairTransactionDto } from '@/api/generated';
import { poolReturns } from '../poolReturns';
import { checkTransfers, getPoolActivity } from '../poolActivity';

const pair = {
  address: 'ct_pool', token0: { address: 'ct_a', decimals: 18 }, token1: { address: 'ct_b', decimals: 6 },
} as PairDto;
const base = {
  token0: 'ct_a',
  token1: 'ct_b',
  reserve0: 4400n * 10n ** 18n,
  reserve1: 17600n * 10n ** 6n,
  balance: 1n,
  totalSupply: 100n,
};
const rows = [true, false].map((deposit) => {
  const amount = deposit ? 100n : 20n;
  return {
    account_address: 'ak_a',
    tx_hash: deposit ? 'th_in' : 'th_out',
    block_height: deposit ? 100 : 300,
    pair,
    tx_type: deposit ? 'add_liquidity' : 'remove_liquidity',
    pair_mint_info: {
      type: deposit ? 'PairMint' : 'PairBurn',
      amount0: String(amount * 10n ** 18n),
      amount1: String(amount * 10n ** 6n),
    },
  } as PairTransactionDto;
});

describe('LP performance', () => {
  it('compares equal current prices and isolates liquidity growth from a price move', () => {
    const summary = poolReturns(pair, rows, base, 0, true);
    expect(summary.current?.map((n) => n.toFixed())).toEqual(['44', '176']);
    const result = summary.comparison!;
    expect(result.holding.toFixed()).toBe('125');
    expect(result.actual.toFixed()).toBe('113');
    expect(result.earned.toFixed()).toBe('8');
    expect(result.difference.toFixed()).toBe('-12');
    expect(result.percent.toFixed()).toBe('-9.6');
  });

  it('gives the same percentage when quoted in the second token', () => {
    const result = poolReturns(pair, rows, base, 1, true).comparison!;
    expect(result.holding.toFixed()).toBe('500');
    expect(result.percent.toFixed()).toBe('-9.6');
  });

  it('does not count a price change as fee income', () => {
    const state = { ...base, reserve0: 4000n * 10n ** 18n, reserve1: 16000n * 10n ** 6n };
    expect(poolReturns(pair, rows, state, 0, true).comparison?.earned.toFixed()).toBe('0');
  });

  it('includes a fully closed pool and a second contribution', () => {
    const entries = [
      ...rows, { ...rows[0], tx_hash: 'other' },
      ...Array.from({ length: 9 }, (_, i) => ({ ...rows[1], tx_hash: String(i) })),
    ];
    const result = poolReturns(pair, entries, { ...base, balance: 0n }, 0, true);
    expect(result.comparison?.difference.toFixed()).toBe('0');
    expect(result.comparison?.earned.toFixed()).toBe('0');
  });

  it('withholds results for transfers, bad ordering, invalid reserves or missing receipts', () => {
    expect(poolReturns(pair, rows, base, 0, false).comparison).toBeNull();
    expect(poolReturns(pair, rows, { ...base, token1: 'other' }, 0, true).current).toBeNull();
    expect(poolReturns(pair, rows, { ...base, reserve1: 0n }, 0, true).comparison).toBeNull();
    expect(poolReturns(pair, [rows[0], rows[0]], base, 0, true).comparison).toBeNull();
    const missing = { ...rows[0], pair_mint_info: null };
    expect(poolReturns(pair, [missing], base, 0, true).incomplete).toBe(true);
    expect(poolReturns(pair, [rows[1]], base, 0, true).comparison).toBeNull();
  });

  it('reconciles LP transfers with all withdrawals, even across pages', async () => {
    const check = () => checkTransfers('ct_pool', 'ak_a', rows, new AbortController().signal);
    const transfer = {
      sender: 'ak_a', recipient: 'ak_pool', contract_id: 'ct_pool', tx_hash: 'th_out',
    };
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const page = (data:object[], next:string|null = null) => request.mockResolvedValueOnce({
      ok: true, json: async () => ({ data, next }),
    });
    try {
      page([transfer]);
      expect(await check()).toBe(true);
      page([]);
      expect(await check()).toBe(false);
      page([{ ...transfer, recipient: 'ak_someone' }]);
      expect(await check()).toBe(false);
      page([transfer], '/v3/aex9/ct_pool/transfers?account=ak_a&cursor=2');
      page([{ ...transfer, tx_hash: 'th_unknown' }]);
      expect(await check()).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it('pages all four operation types and rejects foreign account data', async () => {
    const service = vi.spyOn(DexService, 'listAllPairTransactions');
    const fetch = (address:string) => getPoolActivity(address, new AbortController().signal);
    service.mockImplementation(({ txType, page = 1 }) => {
      const filtered = rows.filter((row) => row.tx_type === txType);
      const items = page === 2 ? [{ ...rows[0], tx_hash: 'th_next', block_height: 200 }] : filtered;
      const count = txType === 'add_liquidity' ? 2 : filtered.length;
      return Promise.resolve({
        items, meta: { totalPages: count, totalItems: count },
      }) as unknown as ReturnType<typeof DexService.listAllPairTransactions>;
    });
    try {
      expect((await fetch('ak_a')).map((row) => row.tx_hash)).toEqual(['th_out', 'th_next', 'th_in']);
      expect(service).toHaveBeenCalledTimes(5);
      await expect(fetch('ak_b')).rejects.toThrow('Unverified');
    } finally { service.mockRestore(); }
  });
});
