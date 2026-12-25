import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as JotaiProvider } from 'jotai';
import { HelmetProvider } from 'react-helmet-async';
import {
  MemoryRouter, Route, Routes, useLocation,
} from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated';
import TokenSaleDetails from '../TokenSaleDetails';

const api = vi.hoisted(() => ({
  findByAddress: vi.fn(),
  listTokenHolders: vi.fn(),
  account: undefined as string | undefined,
}));

vi.mock('@/api/generated/services/TokensService', () => ({
  TokensService: { findByAddress: (...args: unknown[]) => api.findByAddress(...args) },
}));
vi.mock('@/api/generated/services/AccountTokensService', () => ({
  AccountTokensService: { listTokenHolders: (...args: unknown[]) => api.listTokenHolders(...args) },
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ activeAccount: api.account, activeNetwork: { networkId: 'ae_uat' } }),
}));
vi.mock('@/libs/WebSocketClient', () => ({
  default: { subscribeForTokenUpdates: () => () => {} },
}));
vi.mock('@/features/transaction-notification', () => ({
  useTransactionNotification: () => ({ notificationState: { status: 'idle' } }),
}));

// The trade card itself needs a wallet; this one shows the draft the page fills in.
vi.mock('@/features/trending/components/TokenTradeCard', async () => {
  const { useTokenTradeDraft } = await import('@/features/trending/hooks/useTokenTradeDraft');
  return {
    default: function TradeCard({ token, onClose }: { token: TokenDto; onClose?: () => void }) {
      const { draft } = useTokenTradeDraft(token.sale_address, token.address);
      return (
        <section aria-label="Trade card">
          <p>{draft.isBuying ? 'Buying' : 'Selling'}</p>
          <input aria-label={draft.isTokenA ? 'Amount to spend' : 'Amount to receive'} readOnly value={draft.input ?? ''} />
          {onClose && <button type="button" onClick={onClose}>Close trade</button>}
        </section>
      );
    },
  };
});
vi.mock('@/features/trending/components/tabs', () => ({
  TokenFeedTab: ({ token }: { token: TokenDto }) => <p>{`Feed of #${token.name}`}</p>,
  TokenInfoTab: () => <p>Token info</p>,
  TokenTransactionsTab: () => <p>Token transactions</p>,
  TokenHoldersTab: () => <p>Token holders</p>,
  TokenTradeTab: ({ onBuy, onSell }: { onBuy: () => void; onSell: () => void }) => (
    <div>
      <button type="button" onClick={onBuy}>Buy</button>
      <button type="button" onClick={onSell}>Sell</button>
    </div>
  ),
}));
vi.mock('@/features/trending/components/tabs/TokenVotingTab', () => ({
  TokenVotingTab: () => <p>Token votes</p>,
}));
vi.mock('@/components/charts/TokenCandlestickChart', () => ({
  default: () => <figure aria-label="Price chart" />,
}));
vi.mock('@/components/Trendminer/LatestTransactionsCarousel', () => ({
  default: ({ headerStart }: { headerStart: React.ReactNode }) => (
    <section aria-label="Latest trades">{headerStart}</section>
  ),
}));
vi.mock('@/features/chat/components/TokenCommunityChatButton', () => ({ default: () => null }));
vi.mock('@/features/bcl/components', () => ({ TokenSummary: () => null }));
vi.mock('@/features/trending/components/TokenPriceAlerts', () => ({ default: () => null }));
vi.mock('@/features/trending/components/TokenRanking/TokenRanking', () => ({ default: () => null }));
vi.mock('@/features/trending/components/TokenEarnAePrompt', () => ({ default: () => null }));

const LOCKED = 'Create the token to unlock this feature';
const HOLDERS = 7;

const knownToken = (overrides: Partial<TokenDto> = {}) => ({
  address: 'ct_token',
  sale_address: 'ct_sale',
  name: 'SUPER',
  symbol: 'SUPER',
  decimals: 18,
  holders_count: HOLDERS,
  network_id: 'ae_uat',
  ...overrides,
}) as unknown as TokenDto;

const CurrentUrl = () => {
  const { pathname, search } = useLocation();
  return <output aria-label="Current URL">{`${pathname}${search}`}</output>;
};

function renderPage(url: string) {
  return render(
    <HelmetProvider>
      <JotaiProvider>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={[url]}>
            <Routes>
              <Route path="/trends/tokens/:tokenName" element={<TokenSaleDetails />} />
              <Route path="/trends/create" element={<h1>Create a token</h1>} />
            </Routes>
            <CurrentUrl />
          </MemoryRouter>
        </QueryClientProvider>
      </JotaiProvider>
    </HelmetProvider>,
  );
}

const currentUrl = () => screen.getByLabelText('Current URL').textContent;
const tradeCard = () => screen.queryByLabelText('Trade card');
const amountToReceive = () => screen.getByLabelText('Amount to receive');
// The overview shows the holder count once the token has loaded, and a dash before.
const tokenLoaded = () => screen.findByText(String(HOLDERS));

function onPhone() {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query === '(max-width: 767px)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  } as MediaQueryList));
}

function tokenIsUnknown() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  api.findByAddress.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
}

/** Long enough for the page to stop retrying a failed lookup and call the token missing. */
async function lookupGivesUp() {
  await act(() => vi.advanceTimersByTimeAsync(41_000));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  api.account = undefined;
  api.findByAddress.mockReset();
  api.findByAddress.mockResolvedValue(knownToken());
  api.listTokenHolders.mockReset();
  api.listTokenHolders.mockResolvedValue({ items: [] });
});

describe('a token the API does not know', () => {
  // Longer than the 20 characters a token name may have, and not ASCII.
  const name = 'ПРИВЕТ-МИР-ЭТО-ДЛИННЫЙ-ТЕГ';

  it('locks what needs a token and offers to create it under the first 20 characters', async () => {
    tokenIsUnknown();
    renderPage(`/trends/tokens/${encodeURIComponent(name)}`);
    await lookupGivesUp();

    ['Transactions', /^Holders/, 'Voting'].forEach((tab) => {
      const button = screen.getByRole('button', { name: tab });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', LOCKED);
    });
    expect(screen.getByRole('button', { name: 'Posts' })).toBeEnabled();
    expect(screen.getByText('Market data unavailable')).toBeInTheDocument();
    expect(tradeCard()).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Price chart')).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`Create #${name} Token on Superhero.com`));

    fireEvent.click(screen.getByRole('button', { name: 'Create This Token' }));
    expect(currentUrl()).toBe(`/trends/create?tokenName=${encodeURIComponent(name.slice(0, 20))}`);
  });

  it('on a phone locks trading too, and offers creation from the Info tab', async () => {
    onPhone();
    tokenIsUnknown();
    renderPage(`/trends/tokens/${encodeURIComponent(name)}`);
    await lookupGivesUp();

    ['Trade', 'Transactions', 'Holders', 'Voting'].forEach((tab) => {
      const button = screen.getByRole('button', { name: tab });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', LOCKED);
    });
    expect(screen.getByRole('button', { name: 'Feed' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Info' }));
    expect(screen.getByText('Token Not Created Yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create This Token' }));
    expect(currentUrl()).toBe(`/trends/create?tokenName=${encodeURIComponent(name.slice(0, 20))}`);
  });

  it('moves a phone visitor off the Trade tab once the lookup gives up', async () => {
    onPhone();
    tokenIsUnknown();
    renderPage(`/trends/tokens/${encodeURIComponent(name)}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Trade' }));
    expect(screen.getByRole('button', { name: 'Buy' })).toBeInTheDocument();

    await lookupGivesUp();

    expect(screen.queryByRole('button', { name: 'Buy' })).not.toBeInTheDocument();
    expect(screen.getByText(`Feed of #${name}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trade' })).toBeDisabled();
  });
});

describe('the posts of a token', () => {
  it('are there at once for a link by name', () => {
    api.findByAddress.mockReturnValue(new Promise(() => {}));
    renderPage('/trends/tokens/SUPER');

    expect(screen.getByText('Feed of #SUPER')).toBeInTheDocument();
  });

  it('are looked up by its name when the link holds its address', async () => {
    let answer: (token: TokenDto) => void = () => {};
    api.findByAddress.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderPage('/trends/tokens/ct_sale');
    await waitFor(() => expect(api.findByAddress).toHaveBeenCalledWith({ address: 'ct_sale' }));
    expect(screen.queryByText(/Feed of/)).not.toBeInTheDocument();

    answer(knownToken());

    expect(await screen.findByText('Feed of #SUPER')).toBeInTheDocument();
  });
});

describe('a buy prefilled by a link', () => {
  it('fills in the amount to buy once the token is known', async () => {
    renderPage('/trends/tokens/SUPER?trade=buy&amount=12.5');

    expect(await screen.findByLabelText('Trade card')).toHaveTextContent('Buying');
    await waitFor(() => expect(amountToReceive()).toHaveValue('12.5'));
  });

  it.each([
    ['writes an amount in e-notation out in digits', '1.5e3', '1500'],
    ['keeps every digit of a precise amount', '100000.000000000000000001', '100000.000000000000000001'],
    ['keeps every digit of one in e-notation', '1.00000000000000000000001e5', '100000.000000000000000001'],
  ])('%s', async (_case, amount, shown) => {
    renderPage(`/trends/tokens/SUPER?trade=buy&amount=${amount}`);

    await screen.findByLabelText('Trade card');
    await waitFor(() => expect(amountToReceive()).toHaveValue(shown));
  });

  it.each([
    ['not a number', 'trade=buy&amount=abc'],
    ['zero', 'trade=buy&amount=0'],
    ['negative', 'trade=buy&amount=-5'],
    ['more precise than the token', 'trade=buy&amount=0.0000000000000000001'],
    ['a sell', 'trade=sell&amount=5'],
  ])('leaves the amount empty for %s', async (_case, query) => {
    renderPage(`/trends/tokens/SUPER?${query}`);

    expect(await screen.findByLabelText('Trade card')).toHaveTextContent('Buying');
    expect(amountToReceive()).toHaveValue('');
  });

  it('opens the trade sheet with the amount on a phone', async () => {
    onPhone();
    renderPage('/trends/tokens/SUPER?trade=buy&amount=5');

    expect(await screen.findByLabelText('Trade card')).toHaveTextContent('Buying');
    expect(amountToReceive()).toHaveValue('5');
    fireEvent.click(screen.getByRole('button', { name: 'Close trade' }));
    expect(tradeCard()).not.toBeInTheDocument();
  });

  it('holds the buy of a link that hides trading until the Trade tab is opened', async () => {
    onPhone();
    renderPage('/trends/tokens/SUPER?trade=buy&amount=5&showTrade=0');
    await tokenLoaded();
    expect(tradeCard()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trade' }));

    expect(await screen.findByLabelText('Trade card')).toBeInTheDocument();
    expect(amountToReceive()).toHaveValue('5');
    expect(currentUrl()).toBe('/trends/tokens/SUPER?trade=buy&amount=5&showTrade=1');
  });
});

describe('trade panels', () => {
  it('shows the trade card, chart and latest trades by default', async () => {
    renderPage('/trends/tokens/SUPER');

    expect(await screen.findByLabelText('Trade card')).toBeInTheDocument();
    expect(screen.getByLabelText('Price chart')).toBeInTheDocument();
    expect(screen.getByLabelText('Latest trades')).toBeInTheDocument();
  });

  it.each(['0', 'false', 'OFF'])('hides them for showTrade=%s', async (value) => {
    renderPage(`/trends/tokens/SUPER?showTrade=${value}`);
    await tokenLoaded();
    expect(screen.getByRole('button', { name: `Holders (${HOLDERS})` })).toBeEnabled();

    expect(tradeCard()).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Price chart')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Latest trades')).not.toBeInTheDocument();
  });

  it('brings them back on a phone from the Trade tab, which opens a sell in the sheet', async () => {
    onPhone();
    renderPage('/trends/tokens/SUPER?showTrade=off');
    await tokenLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Trade' }));
    expect(currentUrl()).toBe('/trends/tokens/SUPER?showTrade=1');
    expect(tradeCard()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    expect(await screen.findByLabelText('Trade card')).toHaveTextContent('Selling');
    expect(currentUrl()).toBe('/trends/tokens/SUPER?showTrade=1&openTrade=1');

    fireEvent.click(screen.getByRole('button', { name: 'Close trade' }));
    expect(tradeCard()).not.toBeInTheDocument();
    expect(currentUrl()).toBe('/trends/tokens/SUPER?showTrade=1');
  });
});

describe('a token that was just created', () => {
  it('waits for it instead of calling it missing, then drops the creation from the URL', async () => {
    api.findByAddress.mockRejectedValue(new Error('Not Found'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPage('/trends/tokens/NEWCOIN?created=true&txHash=th_created');

    // Longer than a lookup for any other token would retry.
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText('Awaiting confirmation')).toBeInTheDocument();
    expect(screen.getByText('Creating #NEWCOIN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Transactions' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Create This Token' })).not.toBeInTheDocument();

    api.findByAddress.mockResolvedValue(knownToken({ name: 'NEWCOIN', symbol: 'NEWCOIN' }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));

    await waitFor(() => expect(currentUrl()).toBe('/trends/tokens/NEWCOIN'));
    expect(screen.queryByText('Awaiting confirmation')).not.toBeInTheDocument();
    expect(screen.queryByText('Creating #NEWCOIN')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Trade card')).toBeInTheDocument();
  });
});

describe('holdings', () => {
  it('marks a token the connected account holds', async () => {
    api.account = 'ak_holder';
    api.listTokenHolders.mockResolvedValue({
      items: [{ token: { address: 'ct_token', sale_address: 'ct_sale' }, balance: '1' }],
    });
    renderPage('/trends/tokens/SUPER');

    expect(await screen.findByText('In your wallet')).toBeInTheDocument();
  });

  it('does not mark it for a holding of another token the search also matched', async () => {
    api.account = 'ak_holder';
    api.listTokenHolders.mockResolvedValue({
      items: [{ token: { address: 'ct_other', sale_address: 'ct_other_sale' }, balance: '1' }],
    });
    renderPage('/trends/tokens/SUPER');

    await tokenLoaded();
    await waitFor(() => expect(api.listTokenHolders).toHaveBeenCalled());
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.queryByText('In your wallet')).not.toBeInTheDocument();
  });
});
