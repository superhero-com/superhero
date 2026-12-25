import { Buffer } from 'node:buffer';
import { encode, Encoding } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { fillDiskOnNextWrite, installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { createFakeTokenSaleChain } from '@/__tests__/helpers/fakeTokenSaleChain';

/**
 * Browsers without Web Locks keep two tabs from sending the same trade with a reservation in
 * IndexedDB. A tab here is its own copy of the module: tabs share storage and the wallet, not
 * memory.
 */
const account = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);
const saleAddress = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
const token = encode(new Uint8Array(32).fill(3), Encoding.ContractAddress);
const scope = { networkId: 'ae_uat', account, saleAddress };
const count = 100n * 10n ** 18n;
const budget = 10n ** 18n;
const MINUTE_MS = 60_000;

const BUSY = { name: 'TradeMarketBusyError' };

let chain: ReturnType<typeof createFakeTokenSaleChain>;

async function openTab() {
  vi.resetModules();
  const trades = await import('../tradeTransactionRecovery');
  const { contract } = chain.saleFor(chain.sdk);
  const buy = () => trades.withTradeSubmissionLock(scope, (submit) => (
    submit('buy', contract, 'buy', [count.toString()], { amount: budget.toString() }, () => {})
  ));
  return {
    ...trades,
    buy,
    settle: () => trades.reconcileTradeTransaction(scope, chain.sdk.api),
    pending: () => trades.getPendingTradeTransaction(scope),
  };
}

/** Time passes for everyone, but the timers of a tab the browser froze do not run. */
const passWhileFrozen = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  // The SDK passes Node Buffers to RLP's realm-specific Uint8Array check.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  // IndexedDB needs the other timers.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  installIndexedDb();
  chain = createFakeTokenSaleChain({
    account,
    sale: saleAddress,
    token,
    supply: 100_000n * 10n ** 18n,
    ae: 100n * budget,
    networkId: scope.networkId,
  });
});

describe('trades in a browser without Web Locks', () => {
  it('runs where the browser has none', () => {
    expect(navigator.locks).toBeUndefined();
  });

  it('asks the wallet once when two tabs confirm the same trade together', async () => {
    const [first, second] = [await openTab(), await openTab()];

    const results = await Promise.allSettled([first.buy(), second.buy()]);

    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(chain.signed).toEqual(['buy']);
    expect(chain.tokens).toBe(count);
  });

  it('holds the next trade back until the last one has settled, in every tab', async () => {
    const [first, second] = [await openTab(), await openTab()];
    const { hash } = await first.buy();

    await expect(second.buy()).rejects.toMatchObject({
      name: 'TradeTransactionPendingError', transaction: { hash },
    });
    await expect(second.settle()).resolves.toMatchObject({ state: 'confirmed' });
    await second.buy();

    expect(chain.signed).toEqual(['buy', 'buy']);
    expect(chain.tokens).toBe(2n * count);
  });

  it('frees the market when the wallet prompt is declined', async () => {
    const [first, second] = [await openTab(), await openTab()];
    chain.rejectSignatures('User rejected');
    await expect(first.buy()).rejects.toThrow('User rejected');

    await expect(second.buy()).rejects.toThrow('User rejected');
    expect(chain.signed).toEqual(['buy', 'buy']);
    expect(first.pending()).toBeUndefined();
  });

  it('keeps the market for as long as the wallet prompt stays open', async () => {
    const [first, second] = [await openTab(), await openTab()];
    const { requested, release } = chain.holdNextSignature();
    const buying = first.buy();
    await requested;

    for (let minute = 1; minute <= 6; minute += 1) {
      vi.advanceTimersByTime(MINUTE_MS);
      // eslint-disable-next-line no-await-in-loop
      await expect(second.buy()).rejects.toMatchObject(BUSY);
    }

    release();
    await buying;
    expect(chain.signed).toEqual(['buy']);
    expect(chain.tokens).toBe(count);
  });

  it('never sends a trade signed in a tab that lost the market while it was frozen', async () => {
    const [frozen, second] = [await openTab(), await openTab()];
    const { requested, release } = chain.holdNextSignature();
    const buying = frozen.buy();
    await requested;

    passWhileFrozen(MINUTE_MS);
    await expect(second.buy()).rejects.toMatchObject(BUSY);
    passWhileFrozen(MINUTE_MS);
    const { hash } = await second.buy();

    release();
    await expect(buying).rejects.toThrow('This trade is no longer reserved');
    expect(chain.tokens).toBe(count);
    expect(second.pending()).toMatchObject({ hash });
  });

  it('leaves the market to its new holder when the tab that lost it finishes', async () => {
    const [frozen, second, third] = [await openTab(), await openTab(), await openTab()];
    const late = chain.holdNextSignature();
    const buying = frozen.buy();
    await late.requested;
    passWhileFrozen(2 * MINUTE_MS);
    const current = chain.holdNextSignature();
    const buyingInSecond = second.buy();
    await current.requested;

    late.release();
    await expect(buying).rejects.toThrow('This trade is no longer reserved');

    await expect(third.buy()).rejects.toMatchObject(BUSY);
    current.release();
    await buyingInSecond;
    expect(chain.tokens).toBe(count);
  });

  it('keeps an unanswered trade until the tab sending it lets go of the market', async () => {
    const [first, second] = [await openTab(), await openTab()];
    const { postTransaction } = chain.sdk.api;
    let answer!: () => void;
    let sent!: () => void;
    const reachedNode = new Promise<void>((resolve) => { sent = resolve; });
    vi.spyOn(chain.sdk.api, 'postTransaction').mockImplementationOnce(async (body) => {
      const response = await postTransaction(body);
      sent();
      await new Promise<void>((resolve) => { answer = resolve; });
      return response;
    });
    const buying = first.buy();
    await reachedNode;

    // Mined already, but the sending tab still reads the journal it wrote.
    await expect(second.settle()).resolves.toMatchObject({ state: 'pending' });
    expect(first.pending()).toBeDefined();

    answer();
    await buying;
    await expect(second.settle()).resolves.toMatchObject({ state: 'confirmed' });
    expect(first.pending()).toBeUndefined();
  });

  it('refuses to trade, before the wallet is asked, where storage is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const tab = await openTab();

    await expect(tab.buy()).rejects.toThrow('Trade coordination is unavailable in this browser');
    expect(chain.signed).toEqual([]);
  });

  it('refuses to trade, before the wallet is asked, when the reservation cannot be saved', async () => {
    const tab = await openTab();
    fillDiskOnNextWrite();

    await expect(tab.buy()).rejects.toThrow('The disk is full.');
    expect(chain.signed).toEqual([]);

    await tab.buy();
    expect(chain.signed).toEqual(['buy']);
  });
});
