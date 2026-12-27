import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { SuperheroApi } from '@/api/backend';
import ArticlesList from '../ArticlesList';
import { articleLanguage } from '../article-discovery';

const discovery = vi.hoisted(() => ({
  language: undefined as string | undefined,
  order: undefined as string | undefined,
  weights: {} as Record<string, string>,
  pending: vi.fn(),
}));
vi.mock('@/hooks/useContentSettings', () => ({
  useContentSettings: () => {
    const [language, setLanguage] = useState(discovery.language);
    return { ...discovery, language, setLanguage };
  },
}));
vi.mock('@/api/backend', () => ({ SuperheroApi: { listPopularPosts: vi.fn() } }));
vi.mock('@/features/social/utils/pendingPosts', () => ({ pendingPosts: discovery.pending }));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));

const article = (id: string, title: string, language?: string) => ({
  id, title, language, author_address: 'ak_author', published_at: '2026-12-07T09:30:00.000Z',
});
const rows = [
  article('7_v3', 'First'), article('6_v3', 'Second'), article('5_v3', 'Third'),
];
const titles = () => screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent);
const renderList = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/articles']}><ArticlesList /></MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(async () => {
  await changeLanguage('en');
  vi.clearAllMocks();
  discovery.language = undefined;
  discovery.order = undefined;
  discovery.weights = {};
  discovery.pending.mockReturnValue([]);
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: rows })));
});
afterEach(() => vi.unstubAllGlobals());

describe('article discovery', () => {
  it.each([
    ['我喜欢 bitcoin', 'zh'],
    ['Привет, check this out', 'ru'],
    ['مرحبا بالجميع #BITCOIN https://superhero.com/trends', 'ar'],
    ['Hello world 中', 'en'],
    ['#BITCOIN https://x.com/abc ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi', 'und'],
  ])('uses the same script rule as a feed post for %s', (title, expected) => {
    expect(articleLanguage({ title, excerpt: '' })).toBe(expected);
  });

  it('prefers declared languages and keeps neutral titles without fetching documents', async () => {
    discovery.language = 'ar';
    const page = [
      article('9_v3', '中文', 'ar-EG'), article('8_v3', '123'), article('7_v3', 'مرحبا', 'en'),
    ];
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: page })));
    renderList();
    await screen.findByText('中文');
    expect(titles()).toEqual(['中文', '123']);
    expect(fetch).toHaveBeenCalledOnce();
    expect(SuperheroApi.listPopularPosts).not.toHaveBeenCalled();
  });

  it('offers All languages while preserving the next cursor when filtering a full page', async () => {
    discovery.language = 'zh';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ items: rows, next_cursor: 'abc' }))
      .mockResolvedValueOnce(Response.json({ items: [article('4_v3', '故事')] })));
    renderList();
    const showAll = await screen.findByRole('button', { name: 'Show all languages' });
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    fireEvent.click(showAll);
    expect(titles()).toEqual(['First', 'Second', 'Third']);
    expect(fetch).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('故事');
    expect(titles()).toEqual(['First', 'Second', 'Third', '故事']);
  });

  it('ranks loaded originals using a single weighted feed page and retains pending posts', async () => {
    discovery.language = 'en';
    discovery.weights = { reads: 'high' };
    discovery.pending.mockReturnValue([{
      id: '8_v3',
      sender_address: 'ak_author',
      content: 'New article',
      media: [`ipfs:superhero:articles:bafy${'a'.repeat(55)}`],
    }]);
    vi.mocked(SuperheroApi.listPopularPosts).mockResolvedValueOnce({
      items: [{ id: '9_v3', article: { id: '5_v3' } }, { id: '6_v3' }],
    });
    renderList();
    await screen.findByText('New article');
    await waitFor(() => expect(titles()).toEqual(['New article', 'Third', 'Second', 'First']));
    expect(SuperheroApi.listPopularPosts).toHaveBeenCalledExactlyOnceWith({
      page: 1, limit: 100, language: 'en', weights: { reads: 'high' },
    });
  });

  it('keeps every article in date order if popularity is unavailable', async () => {
    discovery.order = 'popular';
    vi.mocked(SuperheroApi.listPopularPosts).mockRejectedValueOnce(new Error('Offline'));
    renderList();
    await screen.findByText('First');
    expect(SuperheroApi.listPopularPosts).toHaveBeenCalledOnce();
    expect(titles()).toEqual(['First', 'Second', 'Third']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('skips ranking for Latest even if weights are saved', async () => {
    discovery.order = 'latest';
    discovery.weights = { comments: 'high' };
    renderList();
    await screen.findByText('First');
    expect(SuperheroApi.listPopularPosts).not.toHaveBeenCalled();
    expect(titles()).toEqual(['First', 'Second', 'Third']);
  });
});
