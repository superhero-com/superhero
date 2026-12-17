import React from 'react';
import { act, renderHook } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  TransactionNotificationProvider,
  TxPayloadType,
  useTransactionNotification,
} from '../transaction-notification.context';

const mockIsTransactionMined = vi.fn();

vi.mock('@/utils/apiRead', () => ({
  isTransactionMined: (...args: any[]) => mockIsTransactionMined(...args),
}));

const LINK_X = { type: TxPayloadType.LinkX } as const;
const POST = { type: TxPayloadType.CreatePost, content: 'gm' } as const;

const TRADE = {
  type: TxPayloadType.BuyToken, tokenName: 'Moon', tokenSymbol: 'MOON', saleAddress: 'ct_sale',
} as const;
const SWAP = {
  type: TxPayloadType.SwapToken, tokenInSymbol: 'AE', tokenOutSymbol: 'MOON', amountIn: '1', amountOut: '2',
} as const;
const tradeOperation = {
  id: 'trade', networkId: 'ae_mainnet', account: 'ak_wallet', saleAddress: 'ct_sale', step: 'buy',
};

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <TransactionNotificationProvider>{children}</TransactionNotificationProvider>
);

/** Lets the in-flight isTransactionMined promise settle. */
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('notifyPendingTx onConfirmed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockIsTransactionMined.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs once, when the poll first sees the transaction mined', async () => {
    mockIsTransactionMined
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const onConfirmed = vi.fn();
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });

    act(() => result.current.notifyPendingTx(LINK_X, 'th_1', { onConfirmed }));
    await flush();
    expect(result.current.notificationState.status).toBe('pending');
    expect(onConfirmed).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(5_000); });
    await flush();
    expect(result.current.notificationState.status).toBe('confirmed');
    expect(onConfirmed).toHaveBeenCalledTimes(1);

    // The poll is stopped; no second call however long it runs.
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await flush();
    expect(onConfirmed).toHaveBeenCalledTimes(1);
  });

  it('does not run when a newer notification supersedes the pending one', async () => {
    let resolveMined!: (mined: boolean) => void;
    mockIsTransactionMined.mockReturnValueOnce(new Promise((r) => { resolveMined = r; }));
    const onConfirmed = vi.fn();
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });

    act(() => result.current.notifyPendingTx(LINK_X, 'th_1', { onConfirmed }));
    act(() => result.current.notifySubmitted(POST));
    // The stale fetch lands after being superseded.
    await act(async () => { resolveMined(true); });
    await flush();

    expect(onConfirmed).not.toHaveBeenCalled();
    expect(result.current.notificationState).toEqual({ status: 'submitted', payload: POST });
  });

  it('keeps polling a newer swap when a trade recovers', async () => {
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });
    const trade = { ...tradeOperation, hash: 'th_trade' };
    mockIsTransactionMined.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const onConfirmed = vi.fn();

    act(() => {
      result.current.beginNotificationOperation(tradeOperation, TRADE);
      result.current.notifyPending(TRADE, trade);
      result.current.notifyPendingTx(SWAP, 'th_swap', { onConfirmed });
      result.current.notifyConfirmed(TRADE, trade);
      result.current.notifyError('Trade expired', TRADE, trade);
      result.current.dismissNotificationOperation(trade);
    });
    await flush();
    expect(result.current.notificationState).toEqual({ status: 'pending', payload: SWAP, txHash: 'th_swap' });

    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(result.current.notificationState).toEqual({ status: 'confirmed', payload: SWAP });
    expect(onConfirmed).toHaveBeenCalledOnce();
  });

  it('only completes the current trade step and hash', () => {
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });
    const trade = { ...tradeOperation, hash: 'th_trade' };
    act(() => {
      result.current.beginNotificationOperation(tradeOperation, TRADE);
      result.current.notifyPending(TRADE, trade);
      result.current.notifyConfirmed(TRADE, { ...trade, step: 'approval' });
      result.current.dismissNotificationOperation({ ...trade, hash: 'th_different' });
    });
    expect(result.current.notificationState.status).toBe('pending');

    act(() => result.current.notifyConfirmed(TRADE, trade));
    expect(result.current.notificationState.status).toBe('confirmed');
  });

  it('hides an operation and drops its result when the active wallet changes', () => {
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });
    const trade = { ...tradeOperation, hash: 'th_trade' };
    act(() => {
      result.current.beginNotificationOperation(tradeOperation, TRADE);
      result.current.notifyPending(TRADE, trade);
      result.current.dismissInactiveNotificationOperation(trade.networkId, 'ak_other');
      result.current.notifyConfirmed(TRADE, trade);
    });
    expect(result.current.notificationState.status).toBe('idle');
  });

  it('still shows confirmed when the callback throws', async () => {
    mockIsTransactionMined.mockResolvedValue(true);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });

    act(() => result.current.notifyPendingTx(LINK_X, 'th_1', {
      onConfirmed: () => { throw new Error('refresh failed'); },
    }));
    await flush();

    expect(result.current.notificationState).toEqual({ status: 'confirmed', payload: LINK_X });
    consoleError.mockRestore();
  });

  it('keeps working for callers that pass no options', async () => {
    mockIsTransactionMined.mockResolvedValue(true);
    const { result } = renderHook(() => useTransactionNotification(), { wrapper });

    act(() => result.current.notifyPendingTx(POST, 'th_2'));
    await flush();

    expect(result.current.notificationState).toEqual({ status: 'confirmed', payload: POST });
  });
});
