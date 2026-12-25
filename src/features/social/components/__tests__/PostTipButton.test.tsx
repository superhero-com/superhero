import { decode, type Encoded } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createSigningSdk } from '@/__tests__/helpers/signingSdk';
import { SuperheroApi } from '@/api/backend';
import { tipStatusAtom } from '@/atoms/tipAtoms';
import ModalProvider from '@/components/ModalProvider';
import TipModal from '@/components/modals/TipModal';
import { clearPendingTransactions } from '@/features/pending-transactions/store';
import { TransactionNotificationProvider } from '@/features/transaction-notification';
import PostTipButton from '../PostTipButton';

/** Tipping a post from its button to the new total, with the real dialog in the real provider. */
const wallet = vi.hoisted(() => ({
  sdk: null as any,
  spend: vi.fn(),
  mined: vi.fn(),
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    sdk: wallet.sdk, activeAccount: 'ak_reader', isActiveAccount: () => true, activeNetwork: {},
  }),
}));
vi.mock('@/hooks/useAccount', () => ({
  useAccount: () => ({ activeAccount: 'ak_reader', balanceAettos: `${100n * 10n ** 18n}` }),
}));
vi.mock('../../utils/tipExecution', () => ({ waitForTip: () => wallet.mined() }));

let total: string | undefined;
const openPost = vi.fn();

function renderButton(author = 'ak_author') {
  const store = createStore();
  render(
    <JotaiProvider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <TransactionNotificationProvider>
          <MemoryRouter>
            <ModalProvider registry={{ tip: TipModal }} />
            {/* In a feed the button sits on a card that opens the post. */}
            <div role="presentation" onClick={openPost}>
              <PostTipButton toAddress={author} postId="13" />
            </div>
          </MemoryRouter>
        </TransactionNotificationProvider>
      </QueryClientProvider>
    </JotaiProvider>,
  );
  return store;
}
const tipButton = () => screen.getByLabelText('Tip post');
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** Without the text jsdom has in place of the icon. */
const label = () => tipButton().lastElementChild!.textContent;

async function tip(amount: string) {
  fireEvent.click(tipButton());
  fireEvent.change(await screen.findByLabelText('Amount (AE)'), { target: { value: amount } });
  fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  clearPendingTransactions();
  total = '2';
  openPost.mockReset();
  vi.spyOn(SuperheroApi, 'getPostTipSummary').mockImplementation(async (postId: string) => {
    if (postId !== '13_v3' || total === undefined) throw new Error('Not found');
    return { totalTips: total };
  });
  wallet.spend.mockReset().mockResolvedValue({ hash: 'th_tip' });
  wallet.mined.mockReset().mockResolvedValue(undefined);
  wallet.sdk = Object.assign(createSigningSdk('ak_reader').sdk, { spend: wallet.spend });
});

describe('tipping a post', () => {
  it.each([
    [undefined, 'Tip'], ['0', 'Tip'], ['0.5', '0.5 AE'], ['2', '2 AE'], ['12.50', '12.5 AE'],
    ['100', '100 AE'], ['1234.56', '1235 AE'],
  ])('shows a total of %s as "%s"', async (tips, shown) => {
    total = tips;
    renderButton();

    await waitFor(() => expect(SuperheroApi.getPostTipSummary).toHaveBeenCalled());
    await waitFor(() => expect(label()).toBe(shown));
  });

  it('sends the tip to the author for this post, then shows the new total', async () => {
    let mine!: () => void;
    wallet.mined.mockReturnValue(new Promise<void>((resolve) => { mine = resolve; }));
    renderButton();
    await waitFor(() => expect(label()).toBe('2 AE'));

    await tip('3');
    await waitFor(() => expect(wallet.spend).toHaveBeenCalledOnce());
    const [amount, recipient, { payload }] = wallet.spend.mock.calls[0];
    expect(amount).toBe(`${3n * 10n ** 18n}`);
    expect(recipient).toBe('ak_author');
    expect(new TextDecoder().decode(decode(payload as Encoded.Bytearray))).toBe('TIP_POST:13_v3');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(label()).toBe('Sending');

    await act(async () => mine());
    await waitFor(() => expect(label()).toBe('Tipped'));
    await pass(3000);
    expect(label()).toBe('5 AE');
  });

  it('does not add a tip to yourself, which the backend never counts', async () => {
    renderButton('ak_reader');
    await waitFor(() => expect(label()).toBe('2 AE'));

    await tip('3');
    await waitFor(() => expect(label()).toBe('Tipped'));
    await pass(3000);
    expect(label()).toBe('2 AE');
  });

  it('shows each of two tips in a row as sent for its full time', async () => {
    wallet.spend.mockResolvedValueOnce({ hash: 'th_first' }).mockResolvedValueOnce({ hash: 'th_second' });
    renderButton();
    await waitFor(() => expect(label()).toBe('2 AE'));
    await tip('3');
    await waitFor(() => expect(label()).toBe('Tipped'));

    await pass(2000);
    await tip('1');
    await waitFor(() => expect(label()).toBe('Tipped'));
    await pass(1000);
    expect(label()).toBe('Tipped');

    await pass(2000);
    expect(label()).toBe('6 AE');
  });

  it('still shows a tip as on its way when an earlier one fails', async () => {
    let fail!: (reason: Error) => void;
    wallet.mined.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockReturnValueOnce(new Promise(() => {}));
    renderButton();
    await tip('3');
    await waitFor(() => expect(wallet.mined).toHaveBeenCalledOnce());
    await tip('1');
    await waitFor(() => expect(wallet.mined).toHaveBeenCalledTimes(2));

    await act(async () => fail(new Error('Tip failed')));
    expect(label()).toBe('Sending');
  });

  it.each([
    ['the wallet refuses', () => wallet.spend.mockRejectedValue(new Error('Rejected by user'))],
    ['the transaction fails', () => wallet.mined.mockRejectedValue(new Error('Tip failed'))],
  ])('leaves the total alone when %s', async (_, fail) => {
    fail();
    const store = renderButton();
    await waitFor(() => expect(label()).toBe('2 AE'));

    await tip('3');
    await waitFor(() => expect(wallet.spend).toHaveBeenCalledOnce());
    await waitFor(() => expect(label()).toBe('2 AE'));
    expect(store.get(tipStatusAtom)).toEqual({});
  });

  it('does not open the post behind the button', async () => {
    renderButton();
    fireEvent.click(tipButton());

    expect(await screen.findByLabelText('Amount (AE)')).toBeInTheDocument();
    expect(openPost).not.toHaveBeenCalled();
  });
});
