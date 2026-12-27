import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { fetchFeedRailSearchItems, type FeedRailSearchItem } from '@/features/trending/api/trendsSearch';
import FeedRailSearch from '../FeedRailSearch';

vi.mock('@/features/trending/api/trendsSearch', async (importOriginal) => ({
  ...await importOriginal<object>(),
  FEED_RAIL_SEARCH_DEBOUNCE_MS: 0,
  fetchFeedRailSearchItems: vi.fn(),
}));

beforeEach(() => {
  changeLanguage('en');
  localStorage.clear();
});

it('shows the newest text of an edited article, also among the recent searches', async () => {
  vi.mocked(fetchFeedRailSearchItems).mockResolvedValue([{
    type: 'post',
    item: {
      id: '4_v3',
      content: 'Old title\n\nOld lines',
      article: { title: 'New title', excerpt: 'New lines', edited: true },
    },
  } as FeedRailSearchItem]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><FeedRailSearch /></MemoryRouter>
    </QueryClientProvider>,
  );
  const input = screen.getByRole('searchbox');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: 'title' } });
  fireEvent.click(await screen.findByText('New title New lines'));

  // Opening the result empties the field, which brings the recent searches back.
  expect(input).toHaveValue('');
  fireEvent.focus(input);
  expect(screen.getByRole('region', { name: 'Recent searches' })).toHaveTextContent('New title New lines');
});

it('promotes an exact hashtag over partial matches and narrows the full search link', async () => {
  vi.mocked(fetchFeedRailSearchItems).mockResolvedValue(['LIVE-MUSIC', 'MUSIC'].map((name) => ({
    type: 'token', item: { name, symbol: name, address: name },
  } as FeedRailSearchItem)));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><FeedRailSearch expanded /></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '#music' } });
  expect((await screen.findAllByRole('button', { name: /Community #/ }))[0]).toHaveTextContent('#MUSIC');
  fireEvent.click(screen.getByRole('button', { name: 'People' }));
  expect(screen.queryByText('#MUSIC')).toBeNull();
  expect(screen.getByRole('link')).toHaveAttribute('href', '/trends/tokens?q=%23music&type=users');
});
