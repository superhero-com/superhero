import { Tag } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  buyWithBudget, ensureSellAllowance, sellWithMinimumReturn, TradeQuoteChangedError,
} from '../executeTokenTrade';

const mocks = vi.hoisted(() => ({ token: vi.fn() }));
vi.mock('bctsl-sdk', () => ({ tokenContractInstance: mocks.token }));

function fixture() {
  let top = 1;
  const onNode = { getTopHeader: vi.fn(async () => { top += 1; return { hash: `mh_block${top}` }; }) };
  const state = {
    allowance: undefined as bigint | undefined,
    price: 50000000000000000n,
    sellReturn: 22500000000000000n,
    failPreparation: false,
    failSubmission: false,
    minedReturnType: 'ok',
    estimatedGas: 1250,
  };
  const writes: string[] = [];
  const call = vi.fn(async (method: string, args: any[], options: any) => {
    if (options.callStatic) {
      // A missing top here recreates the pre-/post-allowance state race.
      expect(options.top).toMatch(/^mh_block/);
      if (method === 'token_contract') return { decodedResult: 'ct_token' };
      if (method === 'meta_info') return { decodedResult: { decimals: 18n } };
      if (method === 'price') return { decodedResult: state.price };
      if (method === 'sell_return') return { decodedResult: state.sellReturn };
      if (method === 'allowance') return { decodedResult: state.allowance };
      if (state.failPreparation && method === 'sell') throw new Error('Read-only preparation failed');
      return { result: { returnType: 'ok', gasUsed: 1000 }, tx: { tag: Tag.ContractCallTx, nonce: 4 } };
    }
    expect(options).toMatchObject({ gasLimit: state.estimatedGas, waitMined: true, confirm: false });
    expect(options).not.toHaveProperty('fee');
    expect(options).not.toHaveProperty('gasPrice');
    expect(options).not.toHaveProperty('top');
    expect(options).not.toHaveProperty('nonce'); // Fresh pending-aware nonce is resolved by the SDK.
    writes.push(method);
    if (state.failSubmission) throw new Error('Ambiguous submission response');
    if (method === 'create_allowance') state.allowance = BigInt(args[1]);
    if (method === 'change_allowance') state.allowance = (state.allowance ?? 0n) + BigInt(args[1]);
    return { hash: `th_${method}`, result: { returnType: state.minedReturnType } };
  });
  const estimateGas = vi.fn(async (method, args, options) => {
    await call(method, args, { ...options, callStatic: true });
    return state.estimatedGas;
  });
  const contract = {
    $options: { onNode, onAccount: { address: 'ak_qa' } },
    $call: call,
    _estimateGas: estimateGas,
  };
  mocks.token.mockResolvedValue(contract);
  const sale = { contract, address: 'ct_sale', aeSdk: { address: 'ak_qa', api: onNode } } as any;
  return {
    sale, call, writes, state, onNode, estimateGas,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('bounded token trades', () => {
  it('uses the SDK gas estimate without replacing its network fee policy', async () => {
    const f = fixture();
    f.state.estimatedGas = 7311;
    await buyWithBudget(f.sale, 1, 0.05, 1);
    expect(f.estimateGas).toHaveBeenCalledOnce();
    expect(f.call).toHaveBeenLastCalledWith('buy', ['1000000000000000000'], expect.objectContaining({
      gasLimit: 7311, amount: '50500000000000000',
    }));
  });

  it('rejects the stale 0.05 AE quote before any signature or write', async () => {
    const f = fixture();
    f.state.price = 169295357432955598n;
    await expect(buyWithBudget(f.sale, 90238.7, 0.05, 1)).rejects.toBeInstanceOf(TradeQuoteChangedError);
    expect(f.writes).toEqual([]);
  });

  it('keeps the attachment capped by the accepted quote, even when fresh price rises', async () => {
    const f = fixture();
    f.state.price = 50400000000000000n;
    await buyWithBudget(f.sale, 31624.72, 0.05, 1);
    expect(f.writes).toEqual(['buy']);
    expect(f.call).toHaveBeenLastCalledWith('buy', ['31624720000000000000000'], expect.objectContaining({
      amount: '50500000000000000', callStatic: false,
    }));
  });

  it('never rounds the purchase cap upward and preserves zero slippage', async () => {
    const f = fixture();
    f.state.price = 1n;
    await buyWithBudget(f.sale, '1', '0.000000000000000001', 0);
    expect(f.call).toHaveBeenLastCalledWith('buy', ['1000000000000000000'], expect.objectContaining({ amount: '1' }));
  });

  it.each([NaN, Infinity, -1, 51])('rejects invalid slippage %s before writes', async (slippage) => {
    const f = fixture();
    await expect(buyWithBudget(f.sale, 1, 0.05, slippage)).rejects.toThrow('Invalid slippage');
    expect(f.writes).toEqual([]);
  });

  it('reuses a mined allowance after failed sell preparation without approving twice', async () => {
    const f = fixture();
    const approval = vi.fn();
    const amount = await ensureSellAllowance(f.sale, 10000, approval);
    f.state.failPreparation = true;
    await expect(sellWithMinimumReturn(f.sale, amount, 0.0225, 1)).rejects.toThrow('Read-only');
    expect(f.writes).toEqual(['create_allowance']);
    f.state.failPreparation = false;
    const retryAmount = await ensureSellAllowance(f.sale, 10000, approval);
    await sellWithMinimumReturn(f.sale, retryAmount, 0.0225, 1);
    expect(f.writes).toEqual(['create_allowance', 'sell']);
    expect(approval).toHaveBeenCalledOnce();
  });

  it('only approves the missing amount and skips a sufficient existing allowance', async () => {
    const f = fixture();
    f.state.allowance = 9000000000000000000n;
    await ensureSellAllowance(f.sale, 10, vi.fn());
    expect(f.call).toHaveBeenLastCalledWith('change_allowance', ['ak_sale', '1000000000000000000'], expect.anything());
    const approval = vi.fn();
    await ensureSellAllowance(f.sale, 1, approval);
    expect(approval).not.toHaveBeenCalled();
    expect(f.writes).toEqual(['change_allowance']);
  });

  it('anchors the sell minimum to the accepted quote through preparation and signing', async () => {
    const f = fixture();
    f.state.sellReturn = 22400000000000000n;
    await sellWithMinimumReturn(f.sale, '10000000000000000000000', 0.0225, 1);
    expect(f.call).toHaveBeenLastCalledWith('sell', ['10000000000000000000000', '22275000000000000'], expect.anything());
    f.state.sellReturn = 20000000000000000n;
    await expect(sellWithMinimumReturn(f.sale, '10000', 0.0225, 1)).rejects.toBeInstanceOf(TradeQuoteChangedError);
    expect(f.writes).toEqual(['sell']);
  });

  it('does not retry an ambiguous submitted transaction', async () => {
    const f = fixture();
    f.state.failSubmission = true;
    await expect(sellWithMinimumReturn(f.sale, '10000', 0.0225, 1)).rejects.toThrow('Ambiguous');
    expect(f.writes).toEqual(['sell']);
  });

  it.each(['account', 'network'])('aborts before signing if the %s changes during preparation', async (change) => {
    const f = fixture();
    if (change === 'account') f.sale.aeSdk.address = 'ak_other';
    else f.sale.aeSdk.api = {};
    await expect(sellWithMinimumReturn(f.sale, '10000', 0.0225, 1)).rejects.toThrow('Wallet or network changed');
    expect(f.writes).toEqual([]);
  });

  it('requires successful mined execution rather than broadcast alone', async () => {
    const f = fixture();
    f.state.minedReturnType = 'revert';
    await expect(buyWithBudget(f.sale, 1, 0.05, 1)).rejects.toThrow('execution was not verified');
    expect(f.writes).toEqual(['buy']);
  });
});
