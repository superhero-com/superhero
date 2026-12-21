import { Buffer } from 'node:buffer';
import {
  buildTx, encode, Encoding, Tag, unpackTx,
  type Encoded,
} from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createFakeTokenSaleChain } from '@/__tests__/helpers/fakeTokenSaleChain';
import { installTradeLocks } from '@/__tests__/helpers/mockTradeLocks';
import {
  forgetOldTradeSettlements,
  getPendingTradeTransaction,
  getTradeSettlement,
  listTradeJournal,
  reconcileTradeTransaction,
  TradeMarketBusyError,
  TradeTransactionPendingError,
  waitForTradeSettlement,
  withTradeSubmissionLock,
} from '../tradeTransactionRecovery';

const account = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);
const saleAddress = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
const token = encode(new Uint8Array(32).fill(3), Encoding.ContractAddress);
const scope = { networkId: 'ae_uat', account, saleAddress };
const supply = 100_000n * 10n ** 18n;
const count = 100n * 10n ** 18n;
const budget = 10n ** 18n;
const journalKey = `trade:submission:v1:${JSON.stringify([scope.networkId, account, saleAddress])}`;
const otherHash = encode(new Uint8Array(32).fill(4), Encoding.TxHash);
const notFound = () => Object.assign(new Error('Transaction not found'), { statusCode: 404 });
const DAY_MS = 24 * 60 * 60 * 1000;
const storedRecord = () => JSON.parse(localStorage.getItem(journalKey)!);

function market() {
  const chain = createFakeTokenSaleChain({
    account, sale: saleAddress, token, supply, ae: 100n * budget, networkId: scope.networkId,
  });
  const { contract } = chain.saleFor(chain.sdk);
  const node = chain.sdk.api;
  const buy = (amount = budget, signal?: AbortSignal) => withTradeSubmissionLock(
    scope,
    (submit) => (
      submit('buy', contract, 'buy', [count.toString()], { amount: amount.toString() }, () => {})
    ),
    signal,
  );
  return {
    buy, chain, contract, node,
  };
}

/** A trade journaled before an unanswered broadcast, on a synced node at height 10. */
async function unansweredTrade(reachedChain = false) {
  const { buy, chain, node } = market();
  if (reachedChain) chain.failTransactionAt('broadcast');
  else vi.spyOn(node, 'postTransaction').mockRejectedValueOnce(new Error('Connection lost'));
  await expect(buy()).rejects.toBeInstanceOf(TradeTransactionPendingError);
  const transaction = getPendingTradeTransaction(scope)!;
  const status = vi.spyOn(node, 'getStatus').mockResolvedValue({
    networkId: scope.networkId, syncing: false, topBlockHeight: 10,
  });
  const settledAccount = vi.spyOn(node, 'getAccountByPubkeyAndHeight')
    .mockResolvedValue({ id: account, nonce: transaction.nonce! - 1 });
  const lookup = vi.spyOn(node, 'getTransactionByHash');
  return {
    lookup, node, settledAccount, status, transaction,
  };
}

beforeEach(() => {
  // The SDK passes Node Buffers to RLP's realm-specific Uint8Array check.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  installTradeLocks();
  localStorage.clear();
});

describe('trade transaction recovery', () => {
  it.each(['broadcast', 'polling', 'receipt'] as const)(
    'keeps the submitted hash through a %s failure and a reload until it settles',
    async (fault) => {
      const { buy, chain, node } = market();
      chain.failTransactionAt(fault);
      if (fault === 'broadcast') await expect(buy()).rejects.toBeInstanceOf(TradeTransactionPendingError);
      else await buy();
      const transaction = getPendingTradeTransaction(scope);
      expect(transaction).toMatchObject({
        ...scope, step: 'buy', nonce: 1, hash: expect.stringMatching(/^th_/),
      });
      expect(chain.tokens).toBe(count);
      expect(getPendingTradeTransaction({ ...scope, networkId: 'ae_mainnet' })).toBeUndefined();
      await expect(buy()).rejects.toMatchObject({ transaction });
      expect(chain.signed).toEqual(['buy']);

      vi.resetModules();
      const reloaded = await import('../tradeTransactionRecovery');
      expect(reloaded.getPendingTradeTransaction(scope)).toEqual(transaction);
      if (fault !== 'broadcast') {
        await expect(reloaded.reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'pending' });
        chain.failTransactionAt(fault, false);
      }
      const results = await Promise.all([
        reloaded.reconcileTradeTransaction(scope, node),
        reloaded.reconcileTradeTransaction(scope, node),
      ]);
      expect(results.map(({ state }) => state).sort()).toEqual(['confirmed', 'pending']);
      expect(results.find(({ state }) => state === 'confirmed')).toMatchObject({
        transaction, receipt: { returnType: 'ok' },
      });
      expect(getPendingTradeTransaction(scope)).toBeUndefined();
      await expect(reloaded.reconcileTradeTransaction(scope, node)).resolves.toEqual({ state: 'none' });
      expect(chain.tokens).toBe(count);
    },
  );

  it('journals an approval for the token contract and settles it on its own', async () => {
    const { chain, node } = market();
    const spender = saleAddress.replace(/^ct_/, 'ak_');
    const approval = await withTradeSubmissionLock(scope, (submit) => (
      submit('approval', chain.tokenContract, 'create_allowance', [spender, '100'], {}, () => {})
    ));
    const journaled = getPendingTradeTransaction(scope);
    expect(journaled).toMatchObject({ hash: approval.hash, step: 'approval', contractAddress: token });
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({
      state: 'confirmed', transaction: journaled,
    });
    expect(chain.allowance).toBe(100n);
    expect(chain.signed).toEqual(['create_allowance']);
    const settlement = { state: 'confirmed', receipt: { returnType: 'ok', log: [] }, settledAt: expect.any(Number) };
    expect(getTradeSettlement(scope, approval.hash)).toMatchObject(settlement);
    await expect(waitForTradeSettlement(approval)).resolves.toMatchObject(settlement);
  });

  it('waits for the settling tab to let go of the market before a follow-up trade', async () => {
    const { chain } = market();
    const spender = saleAddress.replace(/^ct_/, 'ak_');
    const approval = await withTradeSubmissionLock(scope, (submit) => (
      submit('approval', chain.tokenContract, 'create_allowance', [spender, '100'], {}, () => {})
    ));
    let settled = false;
    const wait = waitForTradeSettlement(approval).then(() => { settled = true; });
    let letGo!: () => void;
    // Another tab removes the settled record while it still holds the market.
    const holding = navigator.locks.request(journalKey, {}, async () => {
      localStorage.removeItem(journalKey);
      window.dispatchEvent(new StorageEvent('storage', { key: journalKey, storageArea: localStorage }));
      await new Promise<void>((resolve) => { letGo = resolve; });
    });
    await vi.waitFor(() => expect(letGo).toBeDefined());
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(settled).toBe(false);
    letGo();
    await Promise.all([holding, wait]);
    expect(settled).toBe(true);

    const cancellation = new AbortController();
    const pending = await withTradeSubmissionLock(scope, (submit) => (
      submit('approval', chain.tokenContract, 'change_allowance', [spender, '-100'], {}, () => {})
    ));
    const stopped = waitForTradeSettlement(pending, cancellation.signal);
    cancellation.abort(new Error('Card closed'));
    await expect(stopped).rejects.toThrow('Card closed');
  });

  it('releases a rejected wallet request without ever creating a broadcast record', async () => {
    const { buy, chain, node } = market();
    const post = vi.spyOn(node, 'postTransaction');
    chain.rejectSignatures('Wallet rejected the request');
    await expect(buy()).rejects.toThrow('Wallet rejected the request');
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });

  it('withdraws the wallet request when the order is cancelled', async () => {
    const {
      buy, chain, contract, node,
    } = market();
    const sign = vi.spyOn(contract.$options.onAccount!, 'signTransaction');
    const post = vi.spyOn(node, 'postTransaction');
    const order = new AbortController();
    const signature = chain.holdNextSignature();
    const trade = buy(budget, order.signal);
    await signature.requested;
    expect(sign).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: order.signal }),
    );

    order.abort();
    await expect(trade).rejects.toThrow();
    signature.release();
    await sign.mock.results[0].value;
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(post).not.toHaveBeenCalled();
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
  });

  it('keeps the outcome of a reverted trade without holding the market for a retry', async () => {
    const { buy, chain, node } = market();
    const reverted = await buy(1n);
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({
      state: 'reverted', receipt: { returnType: 'revert' },
    });
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
    expect(getTradeSettlement(scope, reverted.hash)).toMatchObject({
      state: 'reverted', receipt: { returnType: 'revert', returnValue: expect.stringMatching(/^cb_/) },
    });
    expect(listTradeJournal(scope.networkId)).toEqual([{
      transaction: reverted, settlement: expect.objectContaining({ state: 'reverted' }),
    }]);
    await expect(reconcileTradeTransaction(scope, node)).resolves.toEqual({ state: 'none' });
    expect(chain.tokens).toBe(0n);

    const retry = await buy();
    expect(getPendingTradeTransaction(scope)).toEqual(retry);
    expect(getTradeSettlement(scope, reverted.hash)).toBeUndefined();
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'confirmed' });
    expect(chain.tokens).toBe(count);
  });

  it('stores bigint receipt topics as decimal strings and reads them back exactly', async () => {
    const { buy, node } = market();
    const readReceipt = node.getTransactionInfoByHash.bind(node);
    const log = [{ address: saleAddress, data: 'cb_Xfbg4g==', topics: [2n ** 255n + 1n, 7n] }];
    vi.spyOn(node, 'getTransactionInfoByHash').mockImplementation(async (...args: unknown[]) => {
      const { callInfo } = await readReceipt(...args);
      return { callInfo: { ...callInfo, gasPrice: 10n ** 9n, log } };
    });
    const transaction = await buy();
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'confirmed' });
    expect(storedRecord().settlement.receipt).toEqual({
      returnType: 'ok',
      returnValue: expect.any(String),
      log: [{ ...log[0], topics: [(2n ** 255n + 1n).toString(), '7'] }],
    });

    vi.resetModules();
    const reloaded = await import('../tradeTransactionRecovery');
    expect(reloaded.getTradeSettlement(scope, transaction.hash)).toEqual({
      state: 'confirmed',
      settledAt: expect.any(Number),
      receipt: { returnType: 'ok', returnValue: expect.any(String), log },
    });
  });

  it('forgets an outcome a day after it settled, but never a pending trade', async () => {
    const { buy, node } = market();
    await buy(1n);
    await reconcileTradeTransaction(scope, node);
    const { settledAt } = storedRecord().settlement;
    await forgetOldTradeSettlements(settledAt + DAY_MS - 1);
    expect(localStorage.getItem(journalKey)).not.toBeNull();
    await forgetOldTradeSettlements(settledAt + DAY_MS + 1);
    expect(localStorage.getItem(journalKey)).toBeNull();

    const pending = await buy();
    await forgetOldTradeSettlements(Date.now() + 2 * DAY_MS);
    expect(getPendingTradeTransaction(scope)).toEqual(pending);
  });

  it('leaves an old outcome alone while another tab holds the market', async () => {
    const { buy, node } = market();
    await buy(1n);
    await reconcileTradeTransaction(scope, node);
    const later = storedRecord().settlement.settledAt + 2 * DAY_MS;
    await navigator.locks.request(journalKey, {}, async () => {
      await forgetOldTradeSettlements(later);
    });
    expect(localStorage.getItem(journalKey)).not.toBeNull();
    await forgetOldTradeSettlements(later);
    expect(localStorage.getItem(journalKey)).toBeNull();
  });

  it('holds a missing transaction until its signed TTL passes on a synced node', async () => {
    const { node, status, transaction } = await unansweredTrade();
    expect(transaction.ttl).toBeGreaterThan(0);
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'pending' });
    status.mockResolvedValue({
      networkId: scope.networkId, syncing: true, topBlockHeight: transaction.ttl + 10,
    });
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'pending' });
    status.mockResolvedValue({
      networkId: scope.networkId, syncing: false, topBlockHeight: transaction.ttl + 10,
    });
    await expect(reconcileTradeTransaction(scope, node)).resolves.toEqual({
      state: 'expired', transaction,
    });
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
  });

  it('reports a trade superseded once its nonce is used three blocks deep', async () => {
    const {
      lookup, node, settledAccount, transaction,
    } = await unansweredTrade();
    settledAccount.mockResolvedValue({ id: account, nonce: transaction.nonce! });
    await expect(reconcileTradeTransaction(scope, node)).resolves.toEqual({
      state: 'superseded', transaction,
    });
    expect(settledAccount).toHaveBeenCalledWith(account, 7, expect.anything());
    expect(lookup.mock.calls.map(([hash]) => hash)).toEqual([transaction.hash, transaction.hash]);
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
  });

  it('accepts the original transaction when it appears during the nonce check', async () => {
    const {
      lookup, node, settledAccount, transaction,
    } = await unansweredTrade(true);
    settledAccount.mockResolvedValue({ id: account, nonce: transaction.nonce! });
    lookup.mockRejectedValueOnce(notFound());
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({
      state: 'confirmed', transaction, receipt: { returnType: 'ok' },
    });
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
  });

  it.each(['unused', 'unreadable'] as const)('keeps a trade whose nonce is %s pending until it expires', async (nonce) => {
    const {
      node, settledAccount, status, transaction,
    } = await unansweredTrade();
    if (nonce === 'unreadable') settledAccount.mockRejectedValue(new Error('Request timed out'));
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'pending', transaction });
    expect(getPendingTradeTransaction(scope)).toEqual(transaction);
    status.mockResolvedValue({
      networkId: scope.networkId, syncing: false, topBlockHeight: transaction.ttl + 3,
    });
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'expired', transaction });
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
  });

  it('keeps a legacy malformed nonce record until it can verify the original receipt', async () => {
    const {
      lookup, node, settledAccount, transaction,
    } = await unansweredTrade(true);
    const record = JSON.stringify({ ...transaction, nonce: 0 });
    localStorage.setItem(journalKey, record);
    lookup.mockRejectedValueOnce(notFound());
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'pending' });
    expect(localStorage.getItem(journalKey)).toBe(record);
    expect(settledAccount).not.toHaveBeenCalled();
    lookup.mockResolvedValue({
      hash: transaction.hash,
      blockHash: 'mh_original',
      blockHeight: 1,
      tx: {
        type: 'ContractCallTx', callerId: account, contractId: saleAddress, nonce: transaction.nonce,
      },
    });
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({
      state: 'confirmed', receipt: { returnType: 'ok' },
    });
    expect(getPendingTradeTransaction(scope)).toBeUndefined();
  });

  it('preserves an unreadable journal record and blocks a new submission', async () => {
    const { buy, node } = market();
    const post = vi.spyOn(node, 'postTransaction');
    localStorage.setItem(journalKey, '{');
    await expect(buy()).rejects.toThrow('Check your wallet activity before trading');
    expect(localStorage.getItem(journalKey)).toBe('{');
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps a mismatched receipt pending until it can verify the emitting contract', async () => {
    const { buy, chain, node } = market();
    const readReceipt = node.getTransactionInfoByHash.bind(node);
    const receipt = vi.spyOn(node, 'getTransactionInfoByHash').mockImplementation(
      async (...args: unknown[]) => {
        const result = await readReceipt(...args);
        return { callInfo: { ...result.callInfo, contractId: token } };
      },
    );
    await buy();
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'pending' });
    receipt.mockRestore();
    await expect(reconcileTradeTransaction(scope, node)).resolves.toMatchObject({ state: 'confirmed' });
    expect(chain.tokens).toBe(count);
  });

  it('refuses an overlapping signing request for the same scope', async () => {
    const { buy, chain } = market();
    const signature = chain.holdNextSignature();
    const first = buy();
    await signature.requested;
    await expect(buy()).rejects.toBeInstanceOf(TradeMarketBusyError);
    signature.release();
    await first;
    expect(chain.signed).toEqual(['buy']);
  });

  it('keeps a record another tab saved while the wallet was open', async () => {
    const { buy, chain, node } = market();
    const post = vi.spyOn(node, 'postTransaction');
    const signature = chain.holdNextSignature();
    const signing = buy();
    await signature.requested;
    const existing = {
      ...scope,
      hash: otherHash,
      contractAddress: saleAddress,
      step: 'buy',
      nonce: 1,
      ttl: 20,
    };
    localStorage.setItem(journalKey, JSON.stringify(existing));
    signature.release();

    await expect(signing).rejects.toMatchObject({ transaction: existing });
    expect(getPendingTradeTransaction(scope)).toEqual(existing);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ['changes the amount', { amount: (budget + 1n).toString() }, 'The signed transaction does not match the trade'],
    ['refreshes the nonce', { nonce: 2 }, undefined],
    ['sets nonce to zero', { nonce: 0 }, 'invalid transaction nonce'],
    ['sets nonce above the safe integer range', {
      nonce: Number.MAX_SAFE_INTEGER + 1,
      fee: undefined,
    }, 'invalid transaction nonce'],
  ] as const)(
    'checks the signed transaction when the wallet %s',
    async (_, change, error) => {
      const {
        chain, buy, contract, node,
      } = market();
      const signer = contract.$options.onAccount;
      const originalSign = signer.signTransaction.bind(signer);
      vi.spyOn(signer, 'signTransaction').mockImplementation(async (tx: Encoded.Transaction) => {
        const original = unpackTx(await originalSign(tx), Tag.SignedTx);
        const call = unpackTx(tx, Tag.ContractCallTx);
        const signed = buildTx({ ...call, ...change });
        return buildTx({ ...original, encodedTx: signed });
      });
      const post = vi.spyOn(node, 'postTransaction');
      if (error) {
        await expect(buy()).rejects.toThrow(error);
        expect(post).not.toHaveBeenCalled();
        expect(chain.tokens).toBe(0n);
        expect(getPendingTradeTransaction(scope)).toBeUndefined();
      } else {
        await expect(buy()).resolves.toMatchObject({ nonce: 2 });
        expect(post).toHaveBeenCalledOnce();
        expect(chain.tokens).toBe(count);
      }
    },
  );
});
