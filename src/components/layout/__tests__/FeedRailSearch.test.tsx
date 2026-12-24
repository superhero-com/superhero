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
