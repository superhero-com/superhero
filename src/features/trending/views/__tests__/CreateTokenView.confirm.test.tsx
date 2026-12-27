import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import BigNumber from 'bignumber.js';
import { createStore, Provider as JotaiProvider } from 'jotai';
import {
  MemoryRouter, Route, Routes, useParams,
} from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { buyPrice } from '@/__tests__/helpers/bondingCurveContract';
import { createSigningSdk } from '@/__tests__/helpers/signingSdk';
import ModalProvider from '@/components/ModalProvider';
import TransactionConfirmModal from '@/components/modals/TransactionConfirmModal';
import { TransactionNotificationProvider } from '@/features/transaction-notification';
import { useModal } from '@/hooks/useModal';
import CreateTokenView from '../CreateTokenView';

/**
 * What the app shows right before the wallet is asked to sign a new token. The real confirm dialog
 * opens the way the deep-link signer opens it: from inside the contract call.
 */
const WORDS = {
  id: 'WORDS-ak_deployer',
  name: 'WORDS',
  allowed_name_length: '20',
  allowed_name_chars: [
    { SingleChar: [45] },
    { CharRangeFromTo: [48, 57] },
    { CharRangeFromTo: [65, 90] },
  ],
  description: 'Allowed: A–Z, 0–9, and -',
};

const mocks = vi.hoisted(() => ({
  factory: null as any,
  wallet: null as any,
  getToken: vi.fn(),
  createCommunity: vi.fn(),
}));

vi.mock('@/api/backend', () => ({
  SuperheroApi: {
    getToken: (...args: unknown[]) => mocks.getToken(...args),
    getCurrencyRates: async () => ({ usd: 0.003 }),
  },
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: 'ak_active', sdk: mocks.wallet.sdk, staticAeSdk: mocks.wallet.sdk, isActiveAccount: () => true,
  }),
}));
vi.mock('@/hooks/useCommunityFactory', () => ({ useCommunityFactory: () => mocks.factory }));
vi.mock('../../components/BondingCurveGraph', () => ({ default: () => null }));
vi.mock('../../libs/estimateLaunchFee', () => ({
  launchMetadata: () => new Map(),
  estimateLaunchFee: async () => 37500000000000000n,
}));
vi.mock('../../libs/createCommunity', () => ({
  createCommunity: (...args: unknown[]) => mocks.createCommunity(...args),
}));

let openModal: ReturnType<typeof useModal>['openModal'];
const DeepLinkSigner = () => {
  openModal = useModal().openModal;
  return null;
};
/** Resolves once the user confirms in the app's dialog, rejects when they cancel. */
const confirmInDialog = () => new Promise<void>((resolve, reject) => {
  openModal({
    name: 'transaction-confirm',
    props: { onConfirm: resolve, onCancel: () => reject(new Error('Transaction cancelled')) },
  });
});

const TokenPage = () => <p>{`Token page ${useParams().name}`}</p>;

/** The name lookup waits for the user to stop typing. */
const letNameSettle = () => act(async () => { vi.advanceTimersByTime(500); });

async function openForm() {
  render(
    <JotaiProvider store={createStore()}>
      <QueryClientProvider client={new QueryClient()}>
        <DeepLinkSigner />
        <ModalProvider registry={{ 'transaction-confirm': TransactionConfirmModal }} />
        <TransactionNotificationProvider>
          <MemoryRouter initialEntries={['/create']}>
            <Routes>
              <Route path="/create" element={<CreateTokenView />} />
              <Route path="/trends/tokens/:name" element={<TokenPage />} />
            </Routes>
          </MemoryRouter>
        </TransactionNotificationProvider>
      </QueryClientProvider>
    </JotaiProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Hashtag'), { target: { value: 'BITCOIN' } });
  await letNameSettle();
}

const pick = (amount: string) => fireEvent.click(screen.getByRole('button', { name: amount }));
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Launch community' }));

/** The dialog's rows, as "label: value" pairs. */
async function dialogRow(label: string) {
  const dialog = await screen.findByRole('dialog');
  return within(dialog).getByText(label).nextElementSibling!.textContent!.replace(/\u00a0/g, ' ').trim();
}
const numberIn = (text: string) => Number(text.replace(/,/g, '').match(/[\d.]+/)![0]);

/** What the contract call was asked to buy, and what the contract would charge for it, in AE. */
function signedPurchase() {
  const [, , { initialBuyCount }] = mocks.createCommunity.mock.lastCall!;
  const aettos = BigInt(new BigNumber(initialBuyCount).shiftedBy(18).toFixed(0));
  return {
    tokens: Number(initialBuyCount),
    // The contract refuses to price nothing.
    cost: aettos ? new BigNumber(buyPrice(0n, aettos).toString()).shiftedBy(-18).toNumber() : 0,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.wallet = createSigningSdk('ak_active');
  mocks.getToken.mockResolvedValue(null);
  mocks.createCommunity.mockImplementation(async () => { await confirmInDialog(); return 'th_hash'; });
  mocks.factory = {
    activeFactorySchema: { address: 'ct_factory', collections: { [WORDS.id]: WORDS } },
    activeFactoryCollections: [WORDS],
    loadFactorySchema: vi.fn().mockResolvedValue({}),
    getFactory: vi.fn().mockResolvedValue({ address: 'ct_factory' }),
  };
});

describe('confirming a new token', () => {
  it('names the token and what the picked AE buys, then opens its page', async () => {
    await openForm();
    pick('10 AE');
    submit();

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Confirm Token Creation' })).toBeInTheDocument();
    expect(within(dialog).getByText('BITCOIN')).toBeInTheDocument();
    expect(await dialogRow('You spend')).toBe('10.00 AE');
    const receive = await dialogRow('You receive ~');
    expect(receive).toMatch(/#BITCOIN$/);
    const { tokens, cost } = signedPurchase();
    expect(numberIn(receive)).toBeCloseTo(tokens, 1);
    expect(cost).toBeCloseTo(10, 3);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm in Wallet' }));
    expect(await screen.findByText('Token page BITCOIN')).toBeInTheDocument();
  });

  it('shows what a number of tokens costs, as the contract will charge it', async () => {
    await openForm();
    pick('Switch to Tokens');
    pick('5M');
    submit();

    expect(await dialogRow('You receive')).toBe('5,000,000.00 #BITCOIN');
    const { tokens, cost } = signedPurchase();
    expect(tokens).toBe(5_000_000);
    expect(numberIn(await dialogRow('Estimated cost ~'))).toBeCloseTo(cost, 1);
  });

  it('never shows the estimate of an amount picked earlier', async () => {
    await openForm();
    pick('1 AE');
    pick('500 AE');
    submit();

    expect(await dialogRow('You spend')).toBe('500.00 AE');
    expect(numberIn(await dialogRow('You receive ~'))).toBeCloseTo(signedPurchase().tokens, 1);
  });

  it('never shows the cost of a token count picked earlier', async () => {
    await openForm();
    pick('Switch to Tokens');
    pick('500K');
    pick('100M');
    submit();

    expect(await dialogRow('You receive')).toBe('100,000,000.00 #BITCOIN');
    expect(numberIn(await dialogRow('Estimated cost ~'))).toBeCloseTo(signedPurchase().cost, 1);
  });

  it('includes the first buy, estimated fee and total at confirmation', async () => {
    await openForm();
    await screen.findByText('1.0375 AE');
    submit();
    expect(await dialogRow('You spend')).toBe('1.00 AE');
    expect(await dialogRow('Estimated network fee')).toBe('0.0375 AE');
    expect(await dialogRow('Estimated total')).toBe('1.0375 AE');
    expect(signedPurchase().cost).toBeCloseTo(1, 8);
  });

  it('keeps the name as it is while the wallet has it, and the form after a cancel', async () => {
    await openForm();
    pick('10 AE');
    expect(screen.getByLabelText('Hashtag')).not.toHaveAttribute('readonly');
    submit();
    await screen.findByRole('dialog');
    expect(document.getElementById('trend-token-name')).toHaveAttribute('readonly');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText(/Transaction cancelled/)).toBeInTheDocument();
    expect(screen.getByLabelText('Hashtag')).toHaveValue('BITCOIN');
    expect(screen.getByLabelText('Hashtag')).not.toHaveAttribute('readonly');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Launch community' })).toBeEnabled());
  });

  it('does not call the next transaction a token after a cancel', async () => {
    await openForm();
    submit();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/Transaction cancelled/)).toBeInTheDocument();

    act(() => { confirmInDialog().catch(() => {}); });
    const next = await screen.findByRole('dialog');
    expect(within(next).getByRole('heading', { name: 'Confirm Transaction' })).toBeInTheDocument();
    expect(within(next).queryByText('BITCOIN')).not.toBeInTheDocument();
  });

  it('points to the token when somebody registered the name first', async () => {
    mocks.createCommunity.mockRejectedValue(new Error('Invocation failed: "NAME_ALREADY_REGISTERED"'));
    await openForm();
    submit();

    const links = await screen.findAllByRole('link', { name: 'Open #BITCOIN' });
    fireEvent.click(links[0]);
    expect(await screen.findByText('Token page BITCOIN')).toBeInTheDocument();
  });
});
