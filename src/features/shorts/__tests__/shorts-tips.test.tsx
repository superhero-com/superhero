import {
  act, cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider, createStore } from 'jotai';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import { encode, Encoding } from '@aeternity/aepp-sdk';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  clearPendingTransactions, recheckPendingTransactions, resumePendingTransactions,
  PENDING_TRANSACTIONS_STORAGE_KEY, PENDING_TRANSACTION_TIMEOUT_MS,
} from '@/features/pending-transactions/store';
import { tipExecution } from '@/features/social/utils/tipExecution';
import { ShortsTipButton } from '../shorts-tip-button';
import { ShortsTipSync } from '../shorts-tip-sync';
import {
  pendingShortTips, shortTipKey, shortTipPayload, shortTipSummary, trackShortTip,
} from '../shorts-tips';
import { request } from '../api';

const mockOpen = vi.fn();
const notify = {
  notifyPending: vi.fn(), notifyConfirmed: vi.fn(), notifyError: vi.fn(), dismissNotification: vi.fn(), notificationState: { status: 'idle' } as any,
};
vi.mock('@/config', () => ({ CONFIG: { NETWORK: 'ae_uat' } }));
vi.mock('@/hooks/useModal', () => ({ useModal: () => ({ openModal: mockOpen }) }));
vi.mock('@/features/transaction-notification', () => ({ TxPayloadType: { Tip: 'tip' }, useTransactionNotification: () => notify }));
vi.mock('@/features/social/utils/tipExecution', () => ({ tipExecution: vi.fn() }));
vi.mock('../api', () => ({ SHORTS_API: 'https://shorts.example', request: vi.fn() }));
const target = { network: 'ae_uat', contract: encode(new Uint8Array(32).fill(1), Encoding.ContractAddress), id: 'video-1' };
const creator = encode(new Uint8Array(32).fill(2), Encoding.AccountAddress);
const account = encode(new Uint8Array(32).fill(3), Encoding.AccountAddress);
const hash = encode(new Uint8Array(32).fill(4), Encoding.TxHash);
const receipt = {
  txHash: hash, account, recipient: creator, amount: '1500000000000000000', payload: shortTipPayload(target), network: target.network,
};
let summary = {
  ...target, creator, totalTips: '2', count: 1, indexedHashes: [] as string[],
};
let client: QueryClient;
const connect = vi.fn();
function mount(owner = account) {
  const store = createStore(); store.set(activeAccountAtom, owner);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <ShortsTipSync />
        <ShortsTipButton
          target={target}
          creator={creator}
          active
          busy={false}
          onConnect={connect}
        />
      </QueryClientProvider>
    </Provider>,
  );
  return store;
}
beforeEach(() => {
  clearPendingTransactions(); vi.clearAllMocks();
  summary = {
    ...target, creator, totalTips: '2', count: 1, indexedHashes: [],
  };
  vi.mocked(request).mockImplementation(async () => structuredClone(summary) as any);
  vi.mocked(tipExecution).mockResolvedValue('sent');
  notify.notificationState = { status: 'idle' };
});
afterEach(() => { cleanup(); clearPendingTransactions(); client?.clear(); vi.restoreAllMocks(); });

it('opens the shared amount dialog for connected wallets and guests without connecting immediately', async () => {
  const store = mount();
  await screen.findByText('2 AE');
  fireEvent.click(screen.getByRole('button', { name: 'Tip Short' }));
  expect(mockOpen).toHaveBeenCalledWith({ name: 'tip', props: { toAddress: creator, short: target, onConnect: connect } });
  act(() => store.set(activeAccountAtom, null));
  fireEvent.click(screen.getByRole('button', { name: 'Tip Short' }));
  expect(connect).not.toHaveBeenCalled();
  expect(mockOpen).toHaveBeenCalledTimes(2);
});

it('prevents self tips', async () => {
  mount(creator);
  expect(screen.getByRole('button', { name: 'Your Short tips' })).toBeDisabled();
});

it('updates at first verified mining and never counts an indexed receipt twice', async () => {
  mount(); await screen.findByText('2 AE');
  act(() => { trackShortTip(receipt, target); });
  await screen.findByText('Sending');
  expect(notify.notifyConfirmed).not.toHaveBeenCalled();
  vi.mocked(tipExecution).mockResolvedValue('confirmed');
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await screen.findByText('3.5 AE');
  expect(notify.notifyConfirmed).toHaveBeenCalledWith({ type: 'tip', id: hash, account });
  summary = {
    ...summary, totalTips: '3.5', indexedHashes: [hash], count: 2,
  };
  await act(async () => { await client.invalidateQueries({ queryKey: shortTipKey(target) }); });
  expect(screen.getByText('3.5 AE')).toBeInTheDocument();
  expect(screen.queryByText('5 AE')).not.toBeInTheDocument();
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await waitFor(() => expect(pendingShortTips(target)).toHaveLength(0));
});

it('reports failed mining without adding to the total', async () => {
  mount(); await screen.findByText('2 AE');
  act(() => { trackShortTip(receipt, target); });
  await screen.findByText('Sending');
  vi.mocked(tipExecution).mockResolvedValue('failed');
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await waitFor(() => expect(notify.notifyError).toHaveBeenCalledWith('The tip transaction failed', expect.anything()));
  expect(notify.notifyConfirmed).not.toHaveBeenCalled();
  expect(screen.getByText('2 AE')).toBeInTheDocument();
});

it('ends an unconfirmed timeout with an unknown outcome instead of leaving a pending banner', async () => {
  mount(); await screen.findByText('2 AE');
  act(() => { trackShortTip(receipt, target); });
  await screen.findByText('Sending');
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + PENDING_TRANSACTION_TIMEOUT_MS + 1);
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await waitFor(() => expect(notify.notifyError).toHaveBeenCalledWith(
    'The tip is still awaiting confirmation. Check its transaction before sending again.',
    { type: 'tip', id: hash, account },
  ));
  expect(notify.notifyConfirmed).not.toHaveBeenCalled();
  expect(screen.getByText('2 AE')).toBeInTheDocument();
  expect(pendingShortTips(target)).toHaveLength(0);
});

it('clears a tip banner belonging to another wallet without announcing that wallet\'s completion', async () => {
  notify.notificationState = { status: 'pending', payload: { type: 'tip', id: hash, account } };
  mount(creator);
  await waitFor(() => expect(notify.dismissNotification).toHaveBeenCalled());
  vi.mocked(tipExecution).mockResolvedValue('confirmed');
  act(() => { trackShortTip(receipt, target); });
  await waitFor(() => expect(pendingShortTips(target)[0]?.step).toBe('confirmed'));
  expect(notify.notifyConfirmed).not.toHaveBeenCalled();
});

it('recovers a persisted broadcast and rolls back its UI completion during a reorg', async () => {
  const stored = {
    kind: 'tip_short',
    txHash: hash,
    account,
    startedAt: Date.now(),
    step: 'sent',
    meta: {
      ...target, payload: receipt.payload, recipient: creator, amount: receipt.amount, api: 'https://shorts.example',
    },
  };
  localStorage.setItem(PENDING_TRANSACTIONS_STORAGE_KEY, JSON.stringify([stored]));
  mount();
  act(() => resumePendingTransactions({ kind: 'tip_short' }));
  await screen.findByText('Sending');
  vi.mocked(tipExecution).mockResolvedValue('confirmed');
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await screen.findByText('3.5 AE');
  vi.mocked(tipExecution).mockResolvedValue('sent');
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await screen.findByText('Sending');
  expect(pendingShortTips(target)[0].step).toBe('sent');
  vi.mocked(tipExecution).mockResolvedValue('confirmed');
  act(() => recheckPendingTransactions({ kind: 'tip_short' }));
  await screen.findByText('3.5 AE');
});

it('rejects a summary from another deployment', async () => {
  summary.network = 'ae_mainnet';
  await expect(shortTipSummary(target)).rejects.toThrow('identity mismatch');
});
