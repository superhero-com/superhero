import type { ContextType, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Provider as JotaiProvider, createStore } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { installTradeLocks } from '@/__tests__/helpers/mockTradeLocks';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  submittedTradeOperationsAtom, tradeDraftAtom, type SubmittedTradeOperation,
} from '@/atoms/tokenTradeAtoms';
import { AeSdkContext } from '@/context/AeSdkProvider';
import {
  TransactionNotificationProvider, TxPayloadType, useTransactionNotification,
} from '@/features/transaction-notification';
import { track } from '@/lib/journey';
import { trackTokenTrade } from '../../utils/pendingTrades';
import {
  getPendingTradeTransaction, getTradeSettlement, type PendingTradeTransaction,
} from '../../libs/tradeTransactionRecovery';
import { TradeRecoverySync } from '../TradeRecoverySync';

vi.mock('@/lib/journey', () => ({ track: vi.fn() }));
vi.mock('../../utils/pendingTrades', () => ({ trackTokenTrade: vi.fn() }));

const transaction = {
  networkId: 'ae_uat',
  account: 'ak_owner',
  saleAddress: 'ct_sale',
  contractAddress: 'ct_sale',
  hash: 'th_trade',
  nonce: 4,
  ttl: 30,
  step: 'buy',
} as const satisfies PendingTradeTransaction;
const {
  networkId, account, saleAddress, hash,
} = transaction;
const journalKey = `trade:submission:v1:${JSON.stringify([networkId, account, saleAddress])}`;
const saved = JSON.stringify(transaction);
const draft = {
  context: 'trade', isBuying: true, isTokenA: false, input: '1',
};
const notification = { ...transaction, id: 'operation' };
const tradePayload = {
  type: TxPayloadType.BuyToken, tokenName: '', tokenSymbol: '', saleAddress,
} as const;
const swap = {
  type: TxPayloadType.SwapToken,
  tokenInSymbol: 'AE',
  tokenOutSymbol: 'TEST',
  amountIn: '1',
  amountOut: '2',
} as const;
type Outcome = 'confirmed' | 'reverted' | 'expired';
type MinedTransaction = { hash: string; blockHash: string; blockHeight: number };

function testNode() {
  return {
    getStatus: vi.fn(async () => ({ networkId, syncing: false, topBlockHeight: 20 })),
    getAccountByPubkeyAndHeight: vi.fn(async () => ({ id: account, nonce: 0 })),
    getTransactionByHash: vi.fn<(hash: string) => Promise<MinedTransaction>>(async () => {
      throw Object.assign(new Error('Transaction not found'), { statusCode: 404 });
    }),
    getTransactionInfoByHash: vi.fn(),
  };
}

/** A node this tab cannot reach, so what it learns about the trade comes from the journal. */
function unreachableNode() {
  const node = testNode();
  node.getStatus.mockRejectedValue(new Error('Node unavailable'));
  return node;
}

function makeTerminal(node: ReturnType<typeof testNode>, outcome: Outcome) {
  if (outcome === 'expired') {
    node.getStatus.mockResolvedValue({
      networkId, syncing: false, topBlockHeight: transaction.ttl + 3,
    });
    return;
  }
  node.getTransactionByHash.mockResolvedValue({ hash, blockHash: 'mh_block', blockHeight: 19 });
  node.getTransactionInfoByHash.mockResolvedValue({
    callInfo: {
      callerId: account,
      callerNonce: transaction.nonce,
      contractId: transaction.contractAddress,
      height: 19,
      returnType: outcome === 'confirmed' ? 'ok' : 'revert',
      returnValue: 'cb_Xfbg4g==',
      gasPrice: 1000000000n,
      log: [],
    },
  });
}

function mountTab(
  node: ReturnType<typeof testNode>,
  ownsOperation = false,
  otherOperations: Record<string, SubmittedTradeOperation> = {},
) {
  const store = createStore();
  store.set(activeAccountAtom, account);
  store.set(tradeDraftAtom, draft);
  if (ownsOperation) {
    store.set(submittedTradeOperationsAtom, {
      ...otherOperations, [hash]: { transaction, notification, draft },
    });
  }

  const queryClient = new QueryClient();
  const refreshes = [
    vi.spyOn(queryClient, 'invalidateQueries'), vi.spyOn(queryClient, 'resetQueries'),
  ];
  const sdk = { api: node };
  const sdkContext = {
    aeSdk: sdk, staticAeSdk: sdk, activeNetwork: { networkId }, activeAccount: account,
  } as unknown as ContextType<typeof AeSdkContext>;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <JotaiProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <AeSdkContext.Provider value={sdkContext}>
          <TransactionNotificationProvider>
            <TradeRecoverySync />
            {children}
          </TransactionNotificationProvider>
        </AeSdkContext.Provider>
      </QueryClientProvider>
    </JotaiProvider>
  );
  const { result } = renderHook(useTransactionNotification, { wrapper });
  if (ownsOperation) {
    act(() => {
      result.current.beginNotificationOperation(notification, tradePayload);
      result.current.notifyPending(tradePayload, notification);
    });
  }
  return {
    store,
    refreshedKeys: () => refreshes.flatMap(({ mock }) => mock.calls)
      .map(([filters]) => filters?.queryKey),
    notificationState: () => result.current.notificationState,
    result,
  };
}

function expectRefresh(tab: ReturnType<typeof mountTab>) {
  const keys = tab.refreshedKeys();
  expect(keys).toEqual(expect.arrayContaining([
    ['tokenTrade', 'balance', networkId, account, saleAddress],
    ['tokenTrade', 'aeBalance', networkId, account],
    ['TransactionsService.listTransactions', saleAddress],
  ]));
  expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(keys.length);
}

async function recoverAcrossTabs(outcome: Outcome, editOwner = false) {
  const ownerNode = unreachableNode();
  const owner = mountTab(ownerNode, true);
  await waitFor(() => expect(ownerNode.getStatus).toHaveBeenCalled());
  expect(owner.refreshedKeys()).toEqual([]);
  if (editOwner) {
    act(() => {
      owner.store.set(tradeDraftAtom, { ...draft, input: '2', isBuying: false });
      owner.result.current.notifySubmitted(swap);
    });
  }

  const passiveNode = testNode();
  makeTerminal(passiveNode, outcome);
  const passive = mountTab(passiveNode);
  await waitFor(() => expectRefresh(passive));
  expect(getPendingTradeTransaction(transaction)).toBeUndefined();
  expect(getTradeSettlement(transaction, hash)).toMatchObject({ state: outcome });
  expect(passive.notificationState()).toEqual({ status: 'idle' });
  expect(passive.store.get(tradeDraftAtom)).toBe(draft);

  await waitFor(() => expectRefresh(owner));
  expect(owner.store.get(submittedTradeOperationsAtom)).toEqual({});
  expect(ownerNode.getTransactionByHash).not.toHaveBeenCalled();
  return { owner, passive };
}

beforeEach(() => {
  installTradeLocks();
  vi.clearAllMocks();
  localStorage.setItem(journalKey, saved);
});

describe('cross-tab trade settlement', () => {
  it('tracks completion once and updates the submitting tab after a passive tab recovers the receipt', async () => {
    const { owner } = await recoverAcrossTabs('confirmed');

    expect(owner.notificationState()).toMatchObject({ status: 'confirmed', payload: tradePayload });
    expect(owner.store.get(tradeDraftAtom)).toEqual({
      context: draft.context, isBuying: draft.isBuying, isTokenA: false,
    });
    expect(track).toHaveBeenCalledExactlyOnceWith('token_buy_done');
    expect(trackTokenTrade).toHaveBeenCalledExactlyOnceWith({
      account, txHash: hash, saleAddress, side: 'buy',
    });
  });

  it.each(['reverted', 'expired'] as const)('refreshes both tabs and lets the owner retry a trade that %s', async (outcome) => {
    const { owner } = await recoverAcrossTabs(outcome);
    const failedDraft = owner.store.get(tradeDraftAtom);

    expect(failedDraft).toMatchObject({ ...draft, error: expect.any(String) });
    expect(owner.notificationState()).toEqual({ status: 'error', message: failedDraft.error });
    expect(track).not.toHaveBeenCalled();
    expect(trackTokenTrade).not.toHaveBeenCalled();
  });

  it('preserves a newer draft and swap notification when the original trade settles', async () => {
    const { owner } = await recoverAcrossTabs('confirmed', true);

    expect(owner.store.get(tradeDraftAtom)).toEqual({ ...draft, input: '2', isBuying: false });
    expect(owner.notificationState()).toEqual({ status: 'submitted', payload: swap });
    expect(track).toHaveBeenCalledTimes(1);
    expect(trackTokenTrade).toHaveBeenCalledTimes(1);
  });

  it('takes an outcome from its storage event when the next trade has already overwritten it', async () => {
    const node = unreachableNode();
    const owner = mountTab(node, true);
    await waitFor(() => expect(node.getStatus).toHaveBeenCalled());
    const settlement = {
      state: 'confirmed',
      settledAt: Date.now(),
      receipt: {
        returnType: 'ok',
        returnValue: 'cb_Xfbg4g==',
        log: [{ address: saleAddress, data: 'cb_Xfbg4g==', topics: [(2n ** 255n).toString()] }],
      },
    };
    const next = JSON.stringify({ ...transaction, hash: 'th_next', nonce: transaction.nonce + 1 });
    localStorage.setItem(journalKey, next);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: journalKey,
        oldValue: saved,
        newValue: JSON.stringify({ ...transaction, settlement }),
        storageArea: localStorage,
      }));
    });

    await waitFor(() => expectRefresh(owner));
    expect(owner.notificationState()).toMatchObject({ status: 'confirmed', payload: tradePayload });
    expect(owner.store.get(submittedTradeOperationsAtom)).toEqual({});
    expect(getPendingTradeTransaction(transaction)?.hash).toBe('th_next');
    expect(node.getTransactionByHash).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it('settles a passive tab from a stored rejection without reading the node', async () => {
    const node = unreachableNode();
    const passive = mountTab(node);
    await waitFor(() => expect(node.getStatus).toHaveBeenCalled());
    const rejected = JSON.stringify({
      ...transaction, settlement: { state: 'rejected', reason: 'Nonce already used', settledAt: Date.now() },
    });
    localStorage.setItem(journalKey, rejected);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: journalKey, oldValue: saved, newValue: rejected, storageArea: localStorage,
      }));
    });

    await waitFor(() => expectRefresh(passive));
    expect(passive.notificationState()).toEqual({ status: 'idle' });
    expect(passive.store.get(tradeDraftAtom)).toBe(draft);
    expect(node.getTransactionByHash).not.toHaveBeenCalled();
  });

  describe('with an outcome kept from before the tab opened', () => {
    const kept = JSON.stringify({
      ...transaction, settlement: { state: 'rejected', reason: 'Nonce already used', settledAt: Date.now() },
    });
    beforeEach(() => localStorage.setItem(journalKey, kept));

    it('leaves it alone in a tab that did not send it', async () => {
      const node = testNode();
      const passive = mountTab(node);
      // Past the moment an outcome found on mount would have refreshed its market.
      await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 50); }));

      expect(passive.refreshedKeys()).toEqual([]);
      expect(passive.notificationState()).toEqual({ status: 'idle' });
      expect(node.getStatus).not.toHaveBeenCalled();
    });

    it('settles it in the tab that sent it', async () => {
      const owner = mountTab(unreachableNode(), true);

      await waitFor(() => expectRefresh(owner));
      expect(owner.store.get(submittedTradeOperationsAtom)).toEqual({});
      expect(owner.store.get(tradeDraftAtom)).toMatchObject({ error: expect.stringContaining('Nonce already used') });
    });
  });

  it('refreshes a market once when two of its trades settle in one pass', async () => {
    const approval = {
      ...transaction, hash: 'th_approval', nonce: 3, step: 'approval', contractAddress: 'ct_token',
    } as const satisfies PendingTradeTransaction;
    const node = testNode();
    node.getTransactionByHash.mockImplementation(async (minedHash) => ({
      hash: minedHash, blockHash: 'mh_block', blockHeight: 19,
    }));
    node.getTransactionInfoByHash.mockImplementation(async (minedHash: string) => {
      const mined = minedHash === approval.hash ? approval : transaction;
      return {
        callInfo: {
          callerId: account,
          callerNonce: mined.nonce,
          contractId: mined.contractAddress,
          height: 19,
          returnType: 'ok',
          returnValue: 'cb_Xfbg4g==',
          gasPrice: 1000000000n,
          log: [],
        },
      };
    });
    const owner = mountTab(node, true, {
      [approval.hash]: {
        transaction: approval, notification: { ...notification, step: 'approval' }, draft,
      },
    });

    await waitFor(() => expect(owner.store.get(submittedTradeOperationsAtom)).toEqual({}));
    expectRefresh(owner);
  });
});
