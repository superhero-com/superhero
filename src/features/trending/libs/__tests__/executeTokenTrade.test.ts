import { Tag } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  buyWithBudget,
  ensureSellAllowance,
  executeSubmittedTrade,
  sellWithMinimumReturn,
  TradeQuoteChangedError,
  TradeSellNotStartedError,
} from '../executeTokenTrade';
import type { SubmittedTokenOrder, TradeConfirmation } from '../submittedTokenOrder';
import {
  TradeMarketBusyError, TradeTransactionPendingError,
  type LockedTradeSubmit, type PendingTradeTransaction,
} from '../tradeTransactionRecovery';

const ONE_TOKEN = 1000000000000000000n;
const BUY_CAP = 50500000000000000n;
const SELL_COUNT = 10000000000000000000000n;
const SELL_MINIMUM = 22275000000000000n;
type Settlement = { state: string } | undefined;
type Settle = (transaction: unknown, signal?: AbortSignal) => Promise<Settlement>;
const { submit, locked, settled } = vi.hoisted(() => ({
  submit: vi.fn(async (
    step: unknown,
    contract: any,
    method: string,
    args: unknown[],
    options: unknown,
  ) => {
    await contract.$call(method, args, options);
    return { hash: `th_${method}`, step };
  }),
  locked: vi.fn(),
  settled: vi.fn<Settle>(async () => ({ state: 'confirmed' })),
}));
vi.mock('../tradeTransactionRecovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('../tradeTransactionRecovery')>(),
  waitForTradeSettlement: settled,
  withTradeSubmissionLock: async (
    _scope: unknown,
    run: (send: typeof submit) => Promise<unknown>,
  ) => {
    locked();
    return run(submit);
  },
}));

function fixtureOrder(side: 'buy' | 'sell', tokenAmount: bigint, aeLimit: bigint): SubmittedTokenOrder {
  return {
    networkId: 'ae_mainnet',
    account: 'ak_qa',
    saleAddress: 'ct_sale',
    tokenAddress: 'ct_token',
    tokenName: 'Test',
    symbol: 'TEST',
    decimals: 18,
    side,
    inputSide: side === 'sell' ? 'pay' : 'receive',
    input: '1',
    slippage: 1,
    tokenAmount,
    aeLimit,
    expectedAe: 22500000000000000n,
    quotedAe: 22500000000000000n,
    currentPrice: 0n,
    nextPrice: 0n,
  };
}

function fixture() {
  let top = 1;
  const onNode = { getTopHeader: vi.fn(async () => { top += 1; return { hash: `mh_block${top}` }; }) };
  const state = {
    allowance: undefined as bigint | undefined,
    price: 50000000000000000n,
    sellReturn: 22500000000000000n,
    failPreparation: false,
    failSubmission: false,
    approvalTakesEffect: true,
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
    expect(options).toMatchObject({ gasLimit: state.estimatedGas, callStatic: false });
    expect(options).not.toHaveProperty('fee');
    expect(options).not.toHaveProperty('gasPrice');
    expect(options).not.toHaveProperty('top');
    expect(options).not.toHaveProperty('nonce');
    writes.push(method);
    if (state.failSubmission) throw new Error('Ambiguous submission response');
    if (!state.approvalTakesEffect) return { hash: `th_${method}` };
    if (method === 'create_allowance') state.allowance = BigInt(args[1]);
    if (method === 'change_allowance') state.allowance = (state.allowance ?? 0n) + BigInt(args[1]);
    return { hash: `th_${method}`, result: { returnType: 'ok' } };
  });
  const estimateGas = vi.fn(async (method, args, options) => {
    await call(method, args, { ...options, callStatic: true });
    return state.estimatedGas;
  });
  const contract = {
    $options: { address: 'ct_token', onNode, onAccount: { address: 'ak_qa' } },
    $call: call,
    _estimateGas: estimateGas,
  };
  const sale = {
    contract,
    address: 'ct_sale',
    tokenContractInstance: async () => contract,
    aeSdk: { _resolveAccount: () => contract.$options.onAccount, api: onNode },
  } as any;
  const onSigning = vi.fn();
  const submission = (confirmation: TradeConfirmation) => ({
    confirmation, onSigning, assertCurrent: vi.fn(), submit: submit as unknown as LockedTradeSubmit,
  });
  const buy = (count = ONE_TOKEN, cap = BUY_CAP) => (
    buyWithBudget(sale, count, cap, submission({ step: 'buy', order: fixtureOrder('buy', count, cap) }))
  );
  const sell = (count = SELL_COUNT, minimum = SELL_MINIMUM) => sellWithMinimumReturn(sale, count, minimum, submission({ step: 'sell', order: fixtureOrder('sell', count, minimum) }));
  const approve = (count = SELL_COUNT) => ensureSellAllowance(
    sale,
    contract as any,
    count,
    (allowance) => submission({
      step: 'approval', allowance, order: fixtureOrder('sell', count, SELL_MINIMUM),
    }),
  );
  const executeSell = (signal?: AbortSignal) => executeSubmittedTrade(
    sale,
    fixtureOrder('sell', SELL_COUNT, SELL_MINIMUM),
    onSigning,
    vi.fn(),
    undefined,
    signal,
  );
  return {
    sale, call, writes, state, estimateGas, buy, sell, approve, executeSell, onSigning,
  };
}

/** The next broadcast reaches the chain, but its response does not reach this tab. */
function loseNextResponse(hash?: string) {
  submit.mockImplementationOnce(async (...request: any[]) => {
    const [step, contract, method, args, options, , onBroadcast] = request;
    await contract.$call(method, args, options);
    const transaction = { hash: hash ?? `th_${method}`, step } as unknown as PendingTradeTransaction;
    if (!hash) onBroadcast(transaction);
    throw new TradeTransactionPendingError(transaction, new Error('Broadcast acknowledgement was lost'));
  });
}

beforeEach(() => vi.clearAllMocks());

describe('bounded token trades', () => {
  it('uses the SDK gas estimate without replacing its network fee policy', async () => {
    const f = fixture();
    f.state.estimatedGas = 7311;
    await f.buy();
    expect(f.estimateGas).toHaveBeenCalledOnce();
    expect(f.call).toHaveBeenLastCalledWith('buy', ['1000000000000000000'], expect.objectContaining({
      gasLimit: 7311, amount: '50500000000000000',
    }));
  });

  it('rejects the stale 0.05 AE quote before any signature or write', async () => {
    const f = fixture();
    f.state.price = 169295357432955598n;
    const buy = f.buy(90238700000000000000000n);
    await expect(buy).rejects.toBeInstanceOf(TradeQuoteChangedError);
    expect(f.writes).toEqual([]);
  });

  it('keeps the attachment capped by the accepted quote, even when fresh price rises', async () => {
    const f = fixture();
    f.state.price = 50400000000000000n;
    await f.buy(31624720000000000000000n);
    expect(f.writes).toEqual(['buy']);
    expect(f.call).toHaveBeenLastCalledWith('buy', ['31624720000000000000000'], expect.objectContaining({
      amount: '50500000000000000', callStatic: false,
    }));
  });

  it('passes a one-aetto attachment through unchanged', async () => {
    const f = fixture();
    f.state.price = 1n;
    await f.buy(ONE_TOKEN, 1n);
    expect(f.call).toHaveBeenLastCalledWith('buy', ['1000000000000000000'], expect.objectContaining({ amount: '1' }));
  });

  it('reuses a mined allowance after failed sell preparation without approving twice', async () => {
    const f = fixture();
    await f.approve();
    f.state.failPreparation = true;
    await expect(f.sell()).rejects.toThrow('Read-only');
    expect(f.writes).toEqual(['create_allowance']);
    f.state.failPreparation = false;
    await f.approve();
    await f.sell();
    expect(f.writes).toEqual(['create_allowance', 'sell']);
    expect(f.onSigning.mock.calls.filter(([confirmation]) => confirmation.step === 'approval')).toEqual([
      [expect.objectContaining({ allowance: 0n })],
    ]);
  });

  it('sets the sale limit to exactly the amount it sells, raising or lowering it', async () => {
    const f = fixture();
    f.state.allowance = 9000000000000000000n;
    await f.approve(10000000000000000000n);
    expect(f.call).toHaveBeenLastCalledWith('change_allowance', ['ak_sale', '1000000000000000000'], expect.anything());
    expect(f.onSigning).toHaveBeenLastCalledWith(expect.objectContaining({
      step: 'approval', allowance: 9000000000000000000n,
    }));
    await f.approve(ONE_TOKEN);
    expect(f.call).toHaveBeenLastCalledWith('change_allowance', ['ak_sale', '-9000000000000000000'], expect.anything());
    expect(f.state.allowance).toBe(ONE_TOKEN);
    await f.approve(ONE_TOKEN);
    expect(f.onSigning).toHaveBeenCalledTimes(2);
    expect(f.writes).toEqual(['change_allowance', 'change_allowance']);
  });

  it('checks a stale sell return before reading or approving allowance', async () => {
    const f = fixture();
    const onSigning = vi.fn();
    f.state.sellReturn = SELL_MINIMUM - 1n;
    await expect(executeSubmittedTrade(f.sale, fixtureOrder('sell', SELL_COUNT, SELL_MINIMUM), onSigning, vi.fn())).rejects.toBeInstanceOf(TradeQuoteChangedError);
    expect(f.call.mock.calls.map(([method]) => method)).toEqual(['token_contract', 'meta_info', 'sell_return']);
    expect(onSigning).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });

  it('releases the sale after the approval and sells once it settles, rereading the allowance', async () => {
    const f = fixture();
    await f.executeSell();
    const order = (mock: { mock: { invocationCallOrder: number[] } }, index = 0) => (
      mock.mock.invocationCallOrder[index]
    );
    const allowanceReads = f.call.mock.calls.flatMap(([method], index) => (
      method === 'allowance' ? [f.call.mock.invocationCallOrder[index]] : []
    ));
    expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hash: 'th_create_allowance' }), undefined);
    expect(locked).toHaveBeenCalledTimes(2);
    expect(order(locked)).toBeLessThan(allowanceReads[0]);
    expect(order(settled)).toBeLessThan(order(locked, 1));
    expect(order(locked, 1)).toBeLessThan(allowanceReads[1]);
    expect(f.writes).toEqual(['create_allowance', 'sell']);
  });

  it('does not sell when the settled approval left a different allowance', async () => {
    const f = fixture();
    f.state.approvalTakesEffect = false;
    await expect(f.executeSell()).rejects.toBeInstanceOf(TradeSellNotStartedError);
    expect(f.writes).toEqual(['create_allowance']);
  });

  it('sells after an approval whose broadcast response was lost, once it confirms', async () => {
    const f = fixture();
    loseNextResponse();
    await f.executeSell();
    expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hash: 'th_create_allowance' }), undefined);
    expect(f.writes).toEqual(['create_allowance', 'sell']);
    expect(f.onSigning.mock.calls.map(([confirmation]) => confirmation.step)).toEqual(['approval', 'sell']);
  });

  it('does not sell after a lost approval response when the approval expires', async () => {
    const f = fixture();
    loseNextResponse();
    settled.mockResolvedValueOnce({ state: 'expired' });
    const sell = f.executeSell();
    await expect(sell).rejects.toBeInstanceOf(TradeSellNotStartedError);
    await expect(sell).rejects.toThrow('The approval did not complete, so the sell was not sent.');
    expect(locked).toHaveBeenCalledOnce();
    expect(f.writes).toEqual(['create_allowance']);
  });

  it('sends no sell when the card closes while a lost approval response settles', async () => {
    const f = fixture();
    const card = new AbortController();
    loseNextResponse();
    settled.mockImplementationOnce((_transaction, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    }));
    const sell = f.executeSell(card.signal);
    await vi.waitFor(() => expect(settled).toHaveBeenCalledOnce());
    card.abort(new Error('Card closed'));
    await expect(sell).rejects.toThrow('Card closed');
    expect(locked).toHaveBeenCalledOnce();
    expect(f.writes).toEqual(['create_allowance']);
  });

  it('does not mistake a different pending trade for its own approval', async () => {
    const f = fixture();
    loseNextResponse('th_other');
    await expect(f.executeSell()).rejects.toBeInstanceOf(TradeTransactionPendingError);
    expect(settled).not.toHaveBeenCalled();
    expect(f.writes).toEqual(['create_allowance']);
  });

  it('asks for a new submission when another trade takes the sale after the approval', async () => {
    const f = fixture();
    locked
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => { throw new TradeMarketBusyError(); });
    await expect(f.executeSell()).rejects.toThrow(/Submit again to sell/);
    expect(f.writes).toEqual(['create_allowance']);
  });

  it('anchors the sell minimum to the accepted quote through preparation and signing', async () => {
    const f = fixture();
    f.state.sellReturn = 22400000000000000n;
    await f.sell();
    expect(f.call).toHaveBeenLastCalledWith('sell', ['10000000000000000000000', '22275000000000000'], expect.anything());
    f.state.sellReturn = 20000000000000000n;
    const sold = f.sell();
    await expect(sold).rejects.toBeInstanceOf(TradeQuoteChangedError);
    expect(f.writes).toEqual(['sell']);
  });

  it('does not retry an ambiguous submitted transaction', async () => {
    const f = fixture();
    f.state.failSubmission = true;
    await expect(f.sell()).rejects.toThrow('Ambiguous');
    expect(f.writes).toEqual(['sell']);
  });

  it.each(['account', 'network'])('aborts before signing if the %s changes during preparation', async (change) => {
    const f = fixture();
    if (change === 'account') {
      // eslint-disable-next-line no-underscore-dangle
      f.sale.aeSdk._resolveAccount = () => ({ address: 'ak_qa' });
    } else f.sale.aeSdk.api = {};
    await expect(f.sell()).rejects.toThrow('Wallet or network changed');
    expect(f.writes).toEqual([]);
  });
});
