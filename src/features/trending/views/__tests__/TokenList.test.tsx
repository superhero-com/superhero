/* eslint-disable object-curly-newline */
import BigNumber from 'bignumber.js';
import React from 'react';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import TokenList from '../TokenList';

const searchApiMocks = vi.hoisted(() => ({
  loadRanking: vi.fn(),
  fetchTrendSearchPreview: vi.fn(),
  fetchTrendSearchSection: vi.fn(),
  fetchPopularPosts: vi.fn(),
  fetchTopTraders: vi.fn(),
  fetchTrendingTokens: vi.fn(),
}));

const tokenServiceMocks = vi.hoisted(() => ({
  listAll: vi.fn(),
}));

vi.mock('../../api/trendsSearch', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../api/trendsSearch')>();
  return {
    ...mod,
    fetchTrendSearchPreview: (...args: any[]) => searchApiMocks.fetchTrendSearchPreview(...args),
    fetchTrendSearchSection: (...args: any[]) => searchApiMocks.fetchTrendSearchSection(...args),
    fetchPopularPosts: (...args: any[]) => searchApiMocks.fetchPopularPosts(...args),
    fetchTopTraders: (...args: any[]) => searchApiMocks.fetchTopTraders(...args),
    fetchTrendingTokens: (...args: any[]) => searchApiMocks.fetchTrendingTokens(...args),
  };
});

vi.mock('../../../../api/generated', () => ({
  TokensService: {
    listAll: (...args: any[]) => tokenServiceMocks.listAll(...args),
  },
}));

vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('../LeaderboardView', () => ({ default: () => <div>Trader filters</div> }));
vi.mock('@/features/discovery/activityData', () => ({
  cacheOptions: { retry: false },
  loadRanking: (...args: any[]) => searchApiMocks.loadRanking(...args),
  tipRankings: vi.fn(),
}));
vi.mock('@/api/backend', () => ({
  SuperheroApi: { getProfilesByAddresses: async () => [{ address: 'ak_person', public_name: 'alpha.chain' }] },
}));

const factoryMocks = vi.hoisted(() => ({
  collections: [] as Array<{ name: string }>,
}));

vi.mock('@/hooks/useCommunityFactory', () => ({
  useCommunityFactory: () => ({
    activeFactoryCollections: [],
    loadFactorySchema: vi.fn().mockResolvedValue({ collections: {} }),
  }),
  useEnsureFactorySchemaLoaded: () => factoryMocks.collections,
}));

vi.mock('../../../../seo/Head', () => ({
  Head: () => null,
}));

vi.mock('../../../../components/Spinner', () => ({
  default: () => <span data-testid="spinner">spinner</span>,
}));

vi.mock('../../../../components/Trendminer/LatestTransactionsCarouselClassic', () => ({
  default: () => <div data-testid="latest-carousel" />,
}));

vi.mock('../../components/TokenListTable', () => ({
  default: ({ pages, onSort }: any) => (
    <div data-testid="token-list-table">
      {(pages?.[0]?.items ?? []).map((item: any) => (
        <span key={item.address}>{item.name}</span>
      ))}
      <button type="button" onClick={() => onSort('price')}>Price header</button>
    </div>
  ),
}));

vi.mock('../../../social/components/ReplyToFeedItem', () => ({
  default: ({ item }: any) => (
    <div data-testid="reply-to-feed-item">{item.content}</div>
  ),
}));

function renderView(initialEntries?: string[]) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <QueryClientProvider client={client}>
        <TokenList />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

type ObserverCallback = (entries: Array<{ isIntersecting: boolean }>) => void;

let observedSentinels: Set<ObserverCallback>;

function scrollSentinelsIntoView() {
  act(() => {
    observedSentinels.forEach((callback) => callback([{ isIntersecting: true }]));
  });
}

const searchToken = (name: string, index: number) => ({
  address: `ct_${index}`, sale_address: `ct_sale_${index}`, name, symbol: name, price: '1', holders_count: 1, market_cap: '1',
});

const defaultTokenOptions = { orderBy: 'market_cap', orderDirection: 'DESC', collection: 'all' };

function expectSectionFetched(
  tab: string,
  term: string,
  page: number,
  tokenOptions: object = defaultTokenOptions,
) {
  expect(searchApiMocks.fetchTrendSearchSection)
    .toHaveBeenCalledWith(tab, term, page, tokenOptions);
}

function chooseOption(select: string, option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: select }), { key: 'Enter' });
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('TokenList search experience', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    searchApiMocks.loadRanking.mockResolvedValue({
      scores: [{ address: 'ak_person', value: new BigNumber(12), events: 12 }],
    });

    tokenServiceMocks.listAll.mockResolvedValue({
      items: [{ address: 'ct_default', sale_address: 'ct_default_sale', name: 'DEFAULT' }],
      meta: { currentPage: 1, totalPages: 1 },
    });

    searchApiMocks.fetchTopTraders.mockResolvedValue({
      items: [{ address: 'ak_trader', chain_name: 'alpha.chain', pnl_usd: 1200 }],
      meta: { totalItems: 1, totalPages: 1, currentPage: 1 },
    });

    searchApiMocks.fetchTrendingTokens.mockResolvedValue({
      items: [{ address: 'ct_trending', sale_address: 'ct_trending_sale', name: 'TRENDING' }],
      meta: { totalItems: 1, totalPages: 1, currentPage: 1 },
    });

    searchApiMocks.fetchPopularPosts.mockResolvedValue({
      items: [{
        id: 'post_1_v3',
        sender_address: 'ak_author',
        content: 'Popular post',
        media: [],
        topics: [],
        total_comments: 2,
        tx_hash: '',
        tx_args: [],
        contract_address: '',
        type: 'post',
        created_at: '2026-03-27T12:00:00.000Z',
      }],
      meta: { totalItems: 1, totalPages: 1, currentPage: 1 },
    });

    searchApiMocks.fetchTrendSearchPreview.mockResolvedValue({
      tokens: {
        items: [
          { address: 'ct_1', sale_address: 'ct_sale_1', name: 'ALPHA', symbol: 'ALPHA', price: '1', holders_count: 5, market_cap: '10' },
          { address: 'ct_2', sale_address: 'ct_sale_2', name: 'BETA', symbol: 'BETA', price: '2', holders_count: 6, market_cap: '11' },
          { address: 'ct_3', sale_address: 'ct_sale_3', name: 'GAMMA', symbol: 'GAMMA', price: '3', holders_count: 7, market_cap: '12' },
        ],
        meta: { totalItems: 4, totalPages: 2, currentPage: 1 },
      },
      users: {
        items: [{ address: 'ak_user', chain_name: 'user.chain', total_volume: '10', total_tx_count: 3, total_created_tokens: 1 }],
        meta: { totalItems: 1, totalPages: 1, currentPage: 1 },
      },
      posts: {
        items: [{
          id: 'post_search_v3',
          sender_address: 'ak_post',
          content: 'Searchable post',
          media: [],
          topics: [],
          total_comments: 1,
          tx_hash: '',
          tx_args: [],
          contract_address: '',
          type: 'post',
          created_at: '2026-03-27T12:00:00.000Z',
        }],
        meta: { totalItems: 1, totalPages: 1, currentPage: 1 },
      },
    });

    searchApiMocks.fetchTrendSearchSection.mockResolvedValue({
      items: [
        { address: 'ct_1', sale_address: 'ct_sale_1', name: 'ALPHA', symbol: 'ALPHA', price: '1', holders_count: 5, market_cap: '10' },
        { address: 'ct_2', sale_address: 'ct_sale_2', name: 'BETA', symbol: 'BETA', price: '2', holders_count: 6, market_cap: '11' },
        { address: 'ct_3', sale_address: 'ct_sale_3', name: 'GAMMA', symbol: 'GAMMA', price: '3', holders_count: 7, market_cap: '12' },
        { address: 'ct_4', sale_address: 'ct_sale_4', name: 'DELTA', symbol: 'DELTA', price: '4', holders_count: 8, market_cap: '13' },
      ],
      meta: { totalItems: 4, totalPages: 1, currentPage: 1 },
    });

    observedSentinels = new Set();
    Object.defineProperty(window, 'IntersectionObserver', {
      writable: true,
      value: function IntersectionObserverMock(callback: ObserverCallback) {
        return {
          observe() { observedSentinels.add(callback); },
          disconnect() { observedSentinels.delete(callback); },
        };
      },
    });
    window.scrollTo = vi.fn() as typeof window.scrollTo;
    // jsdom lacks it; Radix Select scrolls the highlighted option into view on open.
    Element.prototype.scrollIntoView = vi.fn();
    factoryMocks.collections = [];
  });

  it('keeps the activity strip out of the directory until requested', async () => {
    renderView();
    await screen.findByRole('heading', { name: '#DEFAULT' });
    const activity = screen.getByRole('button', { name: 'Recent activity' });
    expect(screen.queryByTestId('latest-carousel')).toBeNull();
    fireEvent.click(activity);
    expect(activity).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('latest-carousel')).toBeInTheDocument();
    fireEvent.click(activity);
    expect(screen.queryByTestId('latest-carousel')).toBeNull();
  });

  it('starts on highlights and links to the directory, full rankings and conversations', async () => {
    renderView();
    await screen.findByRole('heading', { name: '#DEFAULT' });
    expect(screen.getByRole('button', { name: 'Highlights' })).toHaveAttribute('aria-pressed', 'true');
    expect((await screen.findByText('alpha.chain')).closest('a')).toHaveAttribute('href', '/users/ak_person');
    expect(screen.getByRole('link', { name: 'Launch a community' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Explore all communities' }));
    expect(await screen.findByTestId('token-list-table')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Leaderboard' }));
    expect(await screen.findByText('alpha.chain')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Most followed' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
    expect(await screen.findByText('Popular post')).toBeInTheDocument();
    expect(screen.getByText('Popular Posts')).toBeInTheDocument();
  });

  it.each([
    ['Communities', tokenServiceMocks.listAll, 'Unable to load tokens right now. Please try again.', 'No community token sales are available right now.', 'DEFAULT'],
    ['Leaderboard', searchApiMocks.loadRanking, 'Couldn’t load this activity.', 'No activity recorded yet.', 'alpha.chain'],
  ])('says that %s failed to load rather than that there are none, and can retry', async (tab, load, failed, none, shown) => {
    load.mockRejectedValueOnce(new Error('Service unavailable'));
    renderView([`/trends/tokens?view=${tab.toLowerCase()}`]);

    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.queryByText(none)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry|Try again/ }));
    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(failed)).not.toBeInTheDocument();
  });

  it.each([
    ['Communities', tokenServiceMocks.listAll, 'No community token sales are available right now.'],
    ['Leaderboard', searchApiMocks.loadRanking, 'No activity recorded yet.'],
  ])('says that there are no %s when there are none', async (tab, load, none) => {
    load.mockResolvedValueOnce(tab === 'Leaderboard' ? { scores: [] } : {
      items: [], meta: { totalItems: 0, totalPages: 0, currentPage: 1 },
    });
    renderView([`/trends/tokens?view=${tab.toLowerCase()}`]);

    expect(await screen.findByText(none)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('opens one category with view all and returns to all results', async () => {
    renderView();

    fireEvent.change(screen.getByLabelText('Search hashtags, people or posts'), {
      target: { value: 'hello' },
    });

    await waitFor(() => {
      expect(searchApiMocks.fetchTrendSearchPreview).toHaveBeenCalledWith('hello');
    }, { timeout: 2000 });

    // Await the rendered result, not just the fetch call: the preview paints a tick after the
    // request resolves, and React 19 no longer happens to flush that before `waitFor` returns.
    expect(await screen.findByText('ALPHA')).toBeInTheDocument();
    expect(screen.getByText('user.chain')).toBeInTheDocument();
    expect(screen.getByText('Searchable post')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Community tokens 4' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'View all' }));

    expect(await screen.findByText('DELTA')).toBeInTheDocument();
    expectSectionFetched('tokens', 'hello', 1);
    expect(screen.queryByText('user.chain')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Community tokens 4' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByText('user.chain')).toBeInTheDocument();
    expect(screen.queryByText('DELTA')).not.toBeInTheDocument();
  });

  it('keeps loading a category past the first page, on scroll or on click', async () => {
    const pages = [
      ['ALPHA', 'BETA'],
      ['GAMMA', 'DELTA'],
      ['EPSILON'],
    ];
    searchApiMocks.fetchTrendSearchSection.mockImplementation(
      async (_tab: string, _term: string, page: number) => ({
        items: pages[page - 1].map((name) => searchToken(name, pages.flat().indexOf(name))),
        meta: { totalItems: 5, totalPages: pages.length, currentPage: page },
      }),
    );

    renderView(['/trends/tokens?q=hello&type=tokens']);

    expect(await screen.findByText('BETA')).toBeInTheDocument();
    expect(screen.getByText('5 results')).toBeInTheDocument();

    scrollSentinelsIntoView();

    expect(await screen.findByText('DELTA')).toBeInTheDocument();
    expectSectionFetched('tokens', 'hello', 2);

    fireEvent.click(await screen.findByRole('button', { name: 'Load More' }));

    expect(await screen.findByText('EPSILON')).toBeInTheDocument();
    expectSectionFetched('tokens', 'hello', 3);
    expect(screen.queryByRole('button', { name: 'Load More' })).not.toBeInTheDocument();
    expect(searchApiMocks.fetchTrendSearchSection).toHaveBeenCalledTimes(3);
  });

  it('says so when the opened category has no matches', async () => {
    searchApiMocks.fetchTrendSearchSection.mockResolvedValue({
      items: [],
      meta: { totalItems: 0, totalPages: 0, currentPage: 1 },
    });

    renderView(['/trends/tokens?q=nothing&type=users']);

    expect(await screen.findByText('Nothing found for “nothing”.')).toBeInTheDocument();
    expectSectionFetched('users', 'nothing', 1);
    expect(screen.queryByRole('button', { name: 'Load More' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Sort by' })).not.toBeInTheDocument();
  });

  it('sorts and filters token results like the Tokens view', async () => {
    factoryMocks.collections = [{ name: 'WORDS' }, { name: 'CHINESE' }];
    searchApiMocks.fetchTrendSearchSection.mockImplementation(
      async (_tab: string, _term: string, page: number, options: { collection: string }) => {
        const names = options.collection === 'CHINESE' ? ['GAMMA'] : ['ALPHA', 'BETA'];
        return {
          items: names.map(searchToken),
          meta: { totalItems: names.length, totalPages: 1, currentPage: page },
        };
      },
    );

    renderView(['/trends/tokens?q=hello&type=tokens']);

    expect(await screen.findByText('BETA')).toBeInTheDocument();
    expectSectionFetched('tokens', 'hello', 1);
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Token valuation');
    expect(screen.getByRole('combobox', { name: 'Collection' })).toHaveTextContent('All');

    fireEvent.click(screen.getByRole('button', { name: 'Price header' }));
    await waitFor(() => expectSectionFetched('tokens', 'hello', 1, {
      ...defaultTokenOptions, orderBy: 'price',
    }));
    fireEvent.click(await screen.findByRole('button', { name: 'Price header' }));
    await waitFor(() => expectSectionFetched('tokens', 'hello', 1, {
      ...defaultTokenOptions, orderBy: 'price', orderDirection: 'ASC',
    }));

    chooseOption('Collection', 'Chinese');

    // The filters stay on screen while the filtered results load.
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Price');
    expect(await screen.findByText('GAMMA')).toBeInTheDocument();
    expectSectionFetched('tokens', 'hello', 1, {
      orderBy: 'price', orderDirection: 'ASC', collection: 'CHINESE',
    });
    expect(screen.getByText('1 result')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Community tokens 1' })).toHaveAttribute('aria-pressed', 'true');

    chooseOption('Sort by', 'Newest');

    await waitFor(() => expectSectionFetched('tokens', 'hello', 1, {
      orderBy: 'created_at', orderDirection: 'DESC', collection: 'CHINESE',
    }));
  });

  it('shows fallback view all buttons and opens the full topic when nothing is found', async () => {
    searchApiMocks.fetchTrendSearchPreview.mockResolvedValueOnce({
      tokens: {
        items: [],
        meta: { totalItems: 0, totalPages: 0, currentPage: 1 },
      },
      users: {
        items: [],
        meta: { totalItems: 0, totalPages: 0, currentPage: 1 },
      },
      posts: {
        items: [],
        meta: { totalItems: 0, totalPages: 0, currentPage: 1 },
      },
    });

    renderView();

    fireEvent.change(screen.getByLabelText('Search hashtags, people or posts'), {
      target: { value: 'missing' },
    });

    await waitFor(() => {
      expect(searchApiMocks.fetchTrendSearchPreview).toHaveBeenCalledWith('missing');
    }, { timeout: 2000 });

    await waitFor(() => {
      expect(searchApiMocks.fetchTrendingTokens).toHaveBeenCalled();
      expect(searchApiMocks.fetchTopTraders).toHaveBeenCalled();
      expect(searchApiMocks.fetchPopularPosts).toHaveBeenCalled();
    });

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'View all' })).toHaveLength(3));

    fireEvent.click(screen.getAllByRole('button', { name: 'View all' })[1]);

    expect(await screen.findByText('Trader filters')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leaderboard' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Communities' })).toBeInTheDocument();
  });

  it('does not offer to load more when a collection filter has zero tokens', async () => {
    tokenServiceMocks.listAll.mockReset();
    tokenServiceMocks.listAll.mockResolvedValue({
      items: [],
      meta: { currentPage: 1, totalPages: 0 },
    });

    renderView();

    await waitFor(() => {
      expect(tokenServiceMocks.listAll).toHaveBeenCalled();
    });

    expect(await screen.findByText('No community token sales are available right now.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load More' })).not.toBeInTheDocument();

    // Give any runaway effect a chance to re-fetch before asserting it settled.
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(tokenServiceMocks.listAll).toHaveBeenCalledTimes(1);
  });

  it('shows error panel when search preview fails', async () => {
    searchApiMocks.fetchTrendSearchPreview.mockRejectedValue(
      new Error('Network error'),
    );

    renderView();

    fireEvent.change(screen.getByLabelText('Search hashtags, people or posts'), {
      target: { value: 'fail' },
    });

    await waitFor(() => {
      expect(screen.getByText('Unable to load search results right now. Please try again.')).toBeInTheDocument();
    }, { timeout: 5000 });
  });
});
