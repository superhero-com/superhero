import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { useState } from 'react';
import { DexService } from '@/api/generated';
import type { AddLiquidityState } from '../../types/pool';
import { liquidityEstimate } from '../../utils/liquidityEstimate';
import AddLiquidityForm from '../AddLiquidityForm';

const mocks = vi.hoisted(() => ({
  account: 'ak_test' as string | undefined,
  execute: vi.fn(),
  refresh: vi.fn(),
  clear: vi.fn(),
  position: null as { selectedTokenA: string; selectedTokenB: string } | null,
  ready: true,
  exists: true,
  reference: undefined as string | undefined,
}));
const tokens = [
  {
    address: 'AE', symbol: 'AE', name: 'aeternity', decimals: 18, is_ae: true,
  },
  {
    address: 'ct_test', symbol: 'TEST', name: 'Test token', decimals: 6, is_ae: false,
  },
];
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: mocks.account }), useDex: () => ({ slippagePct: 5, deadlineMins: 30 }) }));
vi.mock('@/components/dex/hooks/useTokenList', () => ({ useTokenList: () => ({ tokens, loading: false }) }));
vi.mock('@/components/dex/hooks/useTokenBalances', () => ({ useTokenBalances: () => ({ balances: { in: '100', out: '200' } }) }));
vi.mock('../../context/PoolProvider', () => ({
  usePool: () => ({
    ...mocks.position,
    currentAction: mocks.position ? 'add' : null,
    onPositionUpdated: mocks.refresh,
    clearSelection: mocks.clear,
  }),
}));
vi.mock('@/api/generated', () => ({ DexService: { getDexTokenByAddress: vi.fn() } }));
vi.mock('@/components/ConnectWalletButton', () => ({ ConnectWalletButton: () => <button type="button">Connect wallet</button> }));
vi.mock('@/components/dex/core/TokenSelector', () => ({ default: ({ selected }: { selected: { symbol: string } }) => <button type="button">{selected?.symbol}</button> }));
vi.mock('../LiquidityConfirmation', () => ({ default: ({ show, onConfirm, disabled }: { show: boolean; onConfirm: () => void; disabled: boolean }) => (show ? <button type="button" disabled={disabled} onClick={onConfirm}>Confirm test deposit</button> : null) }));
const pool = {
  reserveA: 100n * 10n ** 18n, reserveB: 200n * 10n ** 6n, totalSupply: 10n * 10n ** 18n,
};
vi.mock('../../hooks', () => ({
  useAddLiquidity: () => {
    const [state, setState] = useState({
      tokenA: '', tokenB: '', amountA: '', amountB: '', decA: 18, decB: 6, loading: false, error: null,
    } as AddLiquidityState);
    return {
      state: {
        ...state,
        pairExists: mocks.exists,
        pairPreview: mocks.ready ? liquidityEstimate(state, mocks.exists ? pool : null) : null,
      },
      setState,
      // Like the real hook, keeps the last failure's message until the next attempt.
      executeAddLiquidity: async (params: unknown) => {
        setState((prev) => ({ ...prev, error: null }));
        try {
          return await mocks.execute(params);
        } catch (error) {
          setState((prev) => ({ ...prev, error: (error as Error).message }));
          throw error;
        }
      },
      quoteStatus: mocks.ready ? 'ready' : 'error',
      computePairPreview: vi.fn(),
    };
  },
}));
// Like the real hook, no ratio unless enabled (the last argument).
vi.mock('../../hooks/useReferenceRatio', () => ({ useReferenceRatio: (...args: unknown[]) => (args[4] ? mocks.reference : undefined) }));
function mount(to = 'ct_test') {
  return render(<MemoryRouter initialEntries={[`/defi/pool?from=AE&to=${to}`]}><AddLiquidityForm /></MemoryRouter>);
}
function mockNewToken(lookup?: Promise<void>) {
  mocks.exists = false;
  vi.mocked(DexService.getDexTokenByAddress).mockRejectedValue(new Error('Not Found'));
  const fetch = vi.fn(async () => {
    if (lookup) await lookup;
    return Response.json({
      contract_id: 'ct_lonely', name: 'Lonely token', symbol: 'LONELY', decimals: 6,
    });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.position = null;
  mocks.account = 'ak_test'; mocks.ready = true; mocks.exists = true; mocks.reference = undefined;
  mocks.execute.mockResolvedValue('th_result');
});

describe('Add liquidity form', () => {
  it('opens for a token the DEX does not know yet, as "Create pool" links to', async () => {
    const fetch = mockNewToken();
    mount('ct_lonely');

    fireEvent.change(await screen.findByRole('textbox', { name: 'Deposit LONELY' }), { target: { value: '3' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Deposit AE' }), { target: { value: '2' } });
    const review = await screen.findByRole('button', { name: 'Review liquidity' });
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(review);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm test deposit' }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledWith(expect.objectContaining({
      tokenA: 'AE', tokenB: 'ct_lonely', amountA: '2', amountB: '3',
    })));
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/v3\/aex9\/ct_lonely$/));
  });
  it('keeps a deposit entered while the other token is loading', async () => {
    let finishLookup!: () => void;
    const lookup = new Promise<void>((resolve) => { finishLookup = resolve; });
    mockNewToken(lookup);
    mount('ct_lonely');

    const first = await screen.findByRole('textbox', { name: 'Deposit AE' });
    fireEvent.change(first, { target: { value: '2' } });
    expect(first).toHaveValue('2');
    await act(async () => { finishLookup(); });

    expect(screen.getByRole('textbox', { name: 'Deposit LONELY' })).toHaveValue('');
    expect(first).toHaveValue('2');
  });
  it('clears both deposits when switching to a different position', async () => {
    mockNewToken();
    const view = mount('ct_lonely');
    fireEvent.change(await screen.findByRole('textbox', { name: 'Deposit LONELY' }), { target: { value: '3' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Deposit AE' }), { target: { value: '2' } });
    expect(await screen.findByRole('button', { name: 'Review liquidity' })).toBeEnabled();

    mocks.position = { selectedTokenA: 'AE', selectedTokenB: 'ct_test' };
    view.rerender(<MemoryRouter><AddLiquidityForm /></MemoryRouter>);
    expect(screen.getByRole('textbox', { name: 'Deposit TEST' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'Deposit AE' })).toHaveValue('');
  });
  it('links either deposit, blocks insufficient balances and waits for review confirmation', async () => {
    mount();
    const first = await screen.findByRole('textbox', { name: 'Deposit AE' });
    const second = await screen.findByRole('textbox', { name: 'Deposit TEST' });
    fireEvent.change(first, { target: { value: '10' } });
    await waitFor(() => expect(second).toHaveValue('20'));
    fireEvent.change(second, { target: { value: '30' } });
    await waitFor(() => expect(first).toHaveValue('15'));
    fireEvent.change(first, { target: { value: '101' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Not enough AE' })).toBeDisabled());
    fireEvent.change(first, { target: { value: '10' } });
    const review = await screen.findByRole('button', { name: 'Review liquidity' });
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(review);
    expect(mocks.execute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm test deposit' }));
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledWith(expect.objectContaining({
      amountA: '10', amountB: '20', tokenA: 'AE', tokenB: 'ct_test', isAePair: true,
    })));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });
  it('offers the same deposit again after it failed', async () => {
    mocks.execute.mockRejectedValueOnce(new Error('Rejected in the wallet'));
    mount();
    fireEvent.change(await screen.findByRole('textbox', { name: 'Deposit AE' }), { target: { value: '10' } });
    const review = await screen.findByRole('button', { name: 'Review liquidity' });
    const deposit = async () => {
      await waitFor(() => expect(review).toBeEnabled());
      fireEvent.click(review);
      fireEvent.click(screen.getByRole('button', { name: 'Confirm test deposit' }));
    };

    await deposit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Rejected in the wallet');
    await deposit();

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.execute.mock.calls[1]).toEqual(mocks.execute.mock.calls[0]);
  });
  it('shows connect state without balance shortcuts and blocks unavailable pools', async () => {
    mocks.account = undefined;
    const view = mount();
    await screen.findByRole('textbox', { name: 'Deposit AE' });
    expect(screen.getByRole('button', { name: 'Connect wallet' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Max' })).not.toBeInTheDocument();
    mocks.account = 'ak_other';
    mocks.ready = false;
    view.rerender(<MemoryRouter initialEntries={['/defi/pool?from=AE&to=ct_test']}><AddLiquidityForm /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pool unavailable' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
  it('suggests the second deposit for a new pool from AE prices and keeps user edits', async () => {
    mocks.exists = false;
    mocks.reference = '0.25';
    mount();
    const first = await screen.findByRole('textbox', { name: 'Deposit AE' });
    const second = await screen.findByRole('textbox', { name: 'Deposit TEST' });
    fireEvent.change(first, { target: { value: '10' } });
    await waitFor(() => expect(second).toHaveValue('40'));
    expect(screen.getByText('Suggested from AE pool prices. You can edit it.')).toBeInTheDocument();
    fireEvent.change(first, { target: { value: '2' } });
    await waitFor(() => expect(second).toHaveValue('8'));
    fireEvent.change(second, { target: { value: '9' } });
    fireEvent.change(first, { target: { value: '3' } });
    await waitFor(() => expect(first).toHaveValue('3'));
    expect(second).toHaveValue('9');
  });
  it('fills the suggestion when AE prices load after typing and follows them until edited', async () => {
    mocks.exists = false;
    const view = mount();
    const first = await screen.findByRole('textbox', { name: 'Deposit AE' });
    const second = await screen.findByRole('textbox', { name: 'Deposit TEST' });
    const pricesLoad = (reference: string) => {
      mocks.reference = reference;
      view.rerender(<MemoryRouter initialEntries={['/defi/pool?from=AE&to=ct_test']}><AddLiquidityForm /></MemoryRouter>);
    };
    fireEvent.change(first, { target: { value: '10' } });
    expect(second).toHaveValue('');
    pricesLoad('0.25');
    await waitFor(() => expect(second).toHaveValue('40'));
    pricesLoad('0.5');
    await waitFor(() => expect(second).toHaveValue('20'));
    fireEvent.change(second, { target: { value: '9' } });
    pricesLoad('0.25');
    expect(second).toHaveValue('9');
    expect(first).toHaveValue('10');
  });
});
