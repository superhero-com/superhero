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
vi.mock('@/features/social/components/TokenTopicFeed', () => ({
  default: ({ topicName, holdersOnly }: { topicName: string; holdersOnly: boolean }) => (
    <p>{`Token feed ${topicName} ${holdersOnly ? 'holders' : 'all'}`}</p>
  ),
}));
vi.mock('@/features/social/components/TokenTopicComposer', () => ({
  default: ({ tokenName }: { tokenName: string }) => <input aria-label={`Post in #${tokenName}`} />,
}));
vi.mock('@/features/trending/components/tabs', async () => ({
  ...await import('@/features/trending/components/tabs/TokenFeedTab'),
  TokenInfoTab: () => <p>Token info</p>,
  TokenTransactionsTab: () => <p>Token transactions</p>,
  TokenHoldersTab: () => <p>Token holder list</p>,
  TokenTradeTab: ({ onBuy, onSell }: { onBuy: () => void; onSell: () => void }) => (
    <div>
      <button type="button" onClick={onBuy}>Buy</button>
      <button type="button" onClick={onSell}>Sell</button>
    </div>
  ),
}));
vi.mock('@/features/trending/components/tabs/TokenVotingTab', () => ({
  TokenVotingTab: ({ onDiscuss }: { onDiscuss: () => void }) => (
    <div>
      <p>Token votes</p>
      <button type="button" onClick={onDiscuss}>Discuss an idea</button>
    </div>
  ),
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
vi.mock('../../components/community/CommunityChat', () => ({
  default: ({ saleAddress, tag }: { saleAddress: string; tag: string }) => (
    <p>{`Room: #${tag} (${saleAddress})`}</p>
  ),
}));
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
    matches: query === '(max-width: 1023px)',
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

    ['Chat', 'Trade', 'Community fund', 'Token holders', 'Voting'].forEach((tab) => {
      const button = screen.getByRole('button', { name: tab });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', LOCKED);
    });
    expect(screen.getByRole('button', { name: 'Posts' })).toBeEnabled();
    expect(screen.getByText('Market data unavailable')).toBeInTheDocument();
    expect(tradeCard()).not.toBeInTheDocument();
    expect(screen.queryByRole('figure', { name: 'Price chart' })).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`Create #${name} Token on Superhero.com`));

    fireEvent.click(screen.getByRole('button', { name: 'Create This Token' }));
    expect(currentUrl()).toBe(`/trends/create?tokenName=${encodeURIComponent(name.slice(0, 20))}`);
  });

  it('on a phone locks trading too, and offers creation on the community page', async () => {
    onPhone();
    tokenIsUnknown();
    renderPage(`/trends/tokens/${encodeURIComponent(name)}`);
    await lookupGivesUp();

    ['Trade', 'Chat', 'Community fund', 'Token holders', 'Voting'].forEach((tab) => {
      const button = screen.getByRole('button', { name: tab });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', LOCKED);
    });
    expect(screen.getByRole('button', { name: 'Posts' })).toBeEnabled();

    expect(screen.getByText('Token Not Created Yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create This Token' }));
    expect(currentUrl()).toBe(`/trends/create?tokenName=${encodeURIComponent(name.slice(0, 20))}`);
  });

  it('moves a phone visitor off the Trade tab once the lookup gives up', async () => {
    onPhone();
    tokenIsUnknown();
    renderPage(`/trends/tokens/${encodeURIComponent(name)}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Trade' }));
    expect(screen.getByRole('button', { name: 'Trade' })).toHaveAttribute('aria-pressed', 'true');
    expect(tradeCard()).toBeNull();

    await lookupGivesUp();

    expect(screen.queryByRole('button', { name: 'Buy' })).not.toBeInTheDocument();
    expect(screen.getByText(`Token feed #${name.toLowerCase()} all`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trade' })).toBeDisabled();
  });
});

describe('the posts of a token', () => {
  it('are there at once for a link by name', () => {
    api.findByAddress.mockReturnValue(new Promise(() => {}));
    renderPage('/trends/tokens/SUPER');

    expect(screen.getByText('Token feed #super all')).toBeInTheDocument();
  });

  it('are looked up by its name when the link holds its address', async () => {
    let answer: (token: TokenDto) => void = () => {};
    api.findByAddress.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderPage('/trends/tokens/ct_sale');
    await waitFor(() => expect(api.findByAddress).toHaveBeenCalledWith({ address: 'ct_sale' }));
    expect(screen.queryByText(/^Token feed/)).not.toBeInTheDocument();

    answer(knownToken());

    expect(await screen.findByText('Token feed #super all')).toBeInTheDocument();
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
    await tokenLoaded();
    expect(tradeCard()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Trade' }));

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
  it('leads with public posts, then opens the chart, order and history for this token', async () => {
    renderPage('/trends/tokens/SUPER');
    await tokenLoaded();
    expect(screen.getByText('Token feed #super all')).toBeVisible();
    expect(screen.queryByRole('figure', { name: 'Price chart' })).toBeNull();
    expect(screen.queryByLabelText('Latest trades')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    expect(tradeCard()).toHaveTextContent('Selling');
    expect(screen.getByRole('figure', { name: 'Price chart' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByText('Token transactions')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Token info' }));
    expect(screen.getByRole('button', { name: 'Token info' })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each(['0', 'false', 'OFF'])('hides them for showTrade=%s', async (value) => {
    renderPage(`/trends/tokens/SUPER?showTrade=${value}`);
    await tokenLoaded();
    expect(screen.getByRole('button', { name: `Token holders (${HOLDERS})` })).toBeEnabled();

    expect(tradeCard()).not.toBeInTheDocument();
    expect(screen.queryByRole('figure', { name: 'Price chart' })).not.toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: 'Trade' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Create This Token' })).not.toBeInTheDocument();

    api.findByAddress.mockResolvedValue(knownToken({ name: 'NEWCOIN', symbol: 'NEWCOIN' }));
    await act(() => vi.advanceTimersByTimeAsync(10_000));

    await waitFor(() => expect(currentUrl()).toBe('/trends/tokens/NEWCOIN'));
    expect(screen.queryByText('Awaiting confirmation')).not.toBeInTheDocument();
    expect(screen.queryByText('Creating #NEWCOIN')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buy' })).toBeEnabled();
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

describe('hashtag community', () => {
  const music = () => {
    api.findByAddress.mockResolvedValue(knownToken({
      name: 'MUSIC', symbol: 'MUSIC', dao_balance: '76890000000000000000', price: '0.0000568',
    }));
    renderPage('/trends/tokens/ct_sale');
    return tokenLoaded();
  };

  it('opens the linked chat for its own sale and clears only the tab when leaving', async () => {
    renderPage('/trends/tokens/SUPER?tab=chat&showTrade=0');
    expect(await screen.findByText('Room: #SUPER (ct_sale)')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
    expect(screen.getByText('Token feed #super all')).toBeVisible();
    expect(currentUrl()).toBe('/trends/tokens/SUPER?showTrade=0');
  });

  it('uses the resolved hashtag for the feed, filter and draft, even on an address link', async () => {
    await music();
    expect(screen.getByRole('heading', { name: '#MUSIC' })).toBeVisible();
    expect(screen.getByText('Token feed #music all')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Token holders only' }));
    expect(screen.getByText('Token feed #music holders')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'New post' }));
    const editor = screen.getByLabelText('Post in #MUSIC');
    fireEvent.change(editor, { target: { value: 'A track for Friday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Voting' }));
    expect(editor).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
    expect(screen.getByLabelText('Post in #MUSIC')).toHaveValue('A track for Friday');
  });

  it('converts the community fund from aettos and opens proposals for the correct sale', async () => {
    await music();
    fireEvent.click(screen.getByRole('button', { name: 'Explore community fund' }));
    expect(screen.getByText('76.89')).toHaveTextContent('76.89 AE');
    expect(screen.getByRole('link', { name: 'Create proposal' })).toHaveAttribute('href', '/trends/dao/ct_sale?create=1&kind=payout');
    fireEvent.click(screen.getByRole('button', { name: 'See votes' }));
    expect(screen.getByText('Token votes')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Discuss an idea' }));
    expect(screen.getByText('What should we fund next?')).toBeVisible();
    expect(screen.getByLabelText('Post in #MUSIC')).toBeVisible();
  });

  it('shows the community fund and holders on the mobile cover', async () => {
    onPhone();
    await music();
    fireEvent.click(screen.getByRole('button', { name: 'Community fund 76.89 AE' }));
    expect(screen.getByText('What should we fund next?')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Token holders (7)' }));
    expect(screen.getByText('Token holder list')).toBeVisible();
  });

  it('lets visitors open the buy form without losing access to posts', async () => {
    await music();
    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));
    expect(tradeCard()).toHaveTextContent('Buying');
    fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
    expect(tradeCard()).toBeNull();
    expect(screen.getByText('Token feed #music all')).toBeVisible();
  });
});
