import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { SuperheroApi } from '@/api/backend';
import {
  AnalyticsService, PostsAnalyticsService, PostsService, TipsService,
} from '@/api/generated';
import { dailySeries, reportDates } from '../activityData';
import CommunityLeaderboard from '../CommunityLeaderboard';
import StatsPage from '../StatsPage';

vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));

const mount = (page: 'stats' | 'leaderboard') => render(
  <Provider>
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[`/${page}`]}>
          {page === 'stats' ? <StatsPage /> : <CommunityLeaderboard />}
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  </Provider>,
);

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(SuperheroApi, 'getProfilesByAddresses').mockResolvedValue([]);
});

afterEach(() => vi.restoreAllMocks());

describe('Community leaderboard', () => {
  it('counts followers across a snapshot, shares places for ties and links profiles', async () => {
    const graph = vi.spyOn(SuperheroApi, 'fetchJson')
      .mockResolvedValueOnce({
        items: [{ Rate: ['ak_a', '1'] }, { Follow: ['ak_a', 'ak_b'] }],
        next_cursor: 'next+block',
      })
      .mockResolvedValueOnce({
        items: [{ Follow: ['ak_b', 'ak_c'] }, { Block: ['ak_a', 'ak_c'] }],
        next_cursor: null,
      });
    mount('leaderboard');
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(graph.mock.calls[1][0]).toContain('cursor=next%2Bblock');
    expect(rows.map((row) => row.dataset.place)).toEqual(['1', '1']);
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/users/ak_b');
    expect(within(rows[1]).getByRole('link')).toHaveAttribute('href', '/users/ak_c');
  });

  it('loads a creator’s work only on demand and excludes posts by others', async () => {
    vi.spyOn(SuperheroApi, 'fetchJson').mockResolvedValue({ items: [{ Follow: ['ak_a', 'ak_b'] }], next_cursor: null });
    const tokens = vi.spyOn(SuperheroApi, 'listTokens').mockResolvedValue({
      items: [{ name: 'ART', creator_address: 'ak_b', sale_address: 'ct_art' }],
    });
    const posts = vi.spyOn(SuperheroApi, 'listPosts').mockResolvedValue({
      items: [
        { id: '111_v3', content: 'A gallery opening', sender_address: 'ak_b' },
        { id: '222_v3', content: 'Someone else', sender_address: 'ak_c' },
      ],
    });
    mount('leaderboard');
    const preview = await screen.findByRole('button', { name: 'Posts & communities' });
    expect(tokens).not.toHaveBeenCalled();
    expect(posts).not.toHaveBeenCalled();
    fireEvent.click(preview);
    expect((await screen.findByText('#ART')).closest('a')).toHaveAttribute('href', '/trends/tokens/ART');
    expect((await screen.findByText('A gallery opening')).closest('a')).toHaveAttribute('href', '/post/111');
    expect(screen.queryByText('Someone else')).toBeNull();
    expect(posts).toHaveBeenCalledWith(expect.objectContaining({ accountAddress: 'ak_b' }));
    expect(tokens).toHaveBeenCalledWith(expect.objectContaining({ creatorAddress: 'ak_b' }));
  });

  it('ranks tip recipients and senders by exact AE, and counts replies received', async () => {
    vi.spyOn(SuperheroApi, 'fetchJson').mockResolvedValue({ items: [], next_cursor: null });
    const tip = (amount: string, hash: string) => ({
      amount, tx_hash: hash, sender: { address: 'ak_giver' }, receiver: { address: 'ak_creator' },
    });
    const tips = vi.spyOn(TipsService, 'listTips').mockResolvedValue({
      items: [tip('0.1', 'one'), tip('0.2', 'two'), tip('0.2', 'two')], meta: { totalItems: 2 },
    });
    const posts = vi.spyOn(PostsService, 'listAll').mockResolvedValue({
      items: [
        { id: '99_v3', sender_address: 'ak_author', total_comments: 3 },
        { sender_address: 'ak_other', total_comments: 2 },
        { sender_address: 'ak_author', total_comments: 2 },
      ],
    });
    mount('leaderboard');
    fireEvent.click(screen.getByText('Most tipped'));
    expect((await screen.findByText('0.3 AE')).closest('a')).toHaveAttribute('href', '/users/ak_creator');
    fireEvent.click(screen.getByText('Top tippers'));
    expect((await screen.findByText('Total AE sent across all recorded tips.'))).toBeVisible();
    expect(screen.getByText('0.3 AE').closest('a')).toHaveAttribute('href', '/users/ak_giver');
    expect(tips).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Most replied to'));
    expect((await screen.findByText('5')).closest('a')).toHaveAttribute('href', '/users/ak_author');
    expect(screen.getByRole('link', { name: 'Open top discussion' })).toHaveAttribute('href', '/post/99');
    expect(posts).toHaveBeenCalledWith(expect.objectContaining({ orderBy: 'total_comments' }));
  });
});

describe('Public stats', () => {
  it('uses completed UTC days, fills empty post days and distinguishes missing token data', () => {
    const dates = reportDates(2, Date.parse('2024-03-01T00:01:00Z'));
    expect(dates).toEqual(['2024-02-28', '2024-02-29']);
    const days = dailySeries(dates, [{ date: dates[1], total_posts: 4, total_comments: 6 }], []);
    expect(days[0].posts).toBe(0);
    expect(days[0].transactions).toBeUndefined();
    expect(days[1].replies).toBe(6);
  });

  it('does not load reports through a direct link until enabled', () => {
    const posts = vi.spyOn(PostsAnalyticsService, 'getPostsAnalyticsData');
    const market = vi.spyOn(AnalyticsService, 'getAnalyticsData');
    const topics = vi.spyOn(PostsAnalyticsService, 'getTopTopics');
    mount('stats');
    expect(screen.getByRole('button', { name: 'Settings' })).toBeVisible();
    [posts, market, topics].forEach((call) => expect(call).not.toHaveBeenCalled());
  });

  it('shows totals and navigates across days, reports and hashtags', async () => {
    localStorage.setItem('superhero.show-stats.v1', 'true');
    const [date] = reportDates(1);
    vi.spyOn(PostsAnalyticsService, 'getPostsAnalyticsData')
      .mockResolvedValue([{ date, total_posts: 9, total_comments: 4 }]);
    vi.spyOn(AnalyticsService, 'getAnalyticsData')
      .mockResolvedValue([{ date, total_created_tokens: 12, total_transactions: 26 }]);
    vi.spyOn(PostsAnalyticsService, 'getTopTopics')
      .mockResolvedValue([{ topic_name: 'music', post_count: 8 }]);
    mount('stats');
    fireEvent.click(await screen.findByRole('button', { name: /Replies 4/ }));
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    const chart = await screen.findByRole('group', { name: 'Replies' });
    expect(within(chart).getAllByRole('button')).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(screen.getByRole('status')).toHaveTextContent('· 0');
    expect(screen.getByText('#MUSIC').closest('a')).toHaveAttribute('href', '/trends/tokens/MUSIC');
  });
});
