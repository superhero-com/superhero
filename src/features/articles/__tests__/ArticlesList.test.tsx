import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import ArticlesList from '../ArticlesList';

const pending = vi.hoisted(() => vi.fn());
vi.mock('@/features/social/utils/pendingPosts', () => ({ pendingPosts: pending }));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));

const articles = [{
  id: '7_v3',
  title: 'Free to read, paid by tips',
  excerpt: 'Writing here works the other way round.',
  author_address: 'ak_2maRHR7dpLyGUe7YLXyVKEc116SJe4zpQCQNTmUvmFpJhd1gs3',
  published_at: '2026-12-07T09:30:00.000Z',
}];

const renderList = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/articles']}><ArticlesList /></MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(() => {
  pending.mockReturnValue([]);
  window.scrollTo = vi.fn();
  changeLanguage('en');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: articles }), { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe('ArticlesList', () => {
  it('offers a clearly named writing action, a reading list and free reading', async () => {
    renderList();
    expect(screen.getByRole('heading', { level: 1, name: 'Articles' })).toBeInTheDocument();
    const create = screen.getByRole('link', { name: 'Write an article' });
    expect(create).toHaveAttribute('href', '/articles/new');
    expect(create).toHaveTextContent('Write an article');
    expect(screen.getByText('Reading list')).toBeInTheDocument();
    expect(screen.getByText('Read for free. Writers keep 100% of your tips.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/');
    expect(await screen.findByRole('heading', { level: 2, name: articles[0].title })).toBeInTheDocument();
    expect(screen.queryByText('1 min read')).not.toBeInTheDocument();
  });

  it('lets readers reveal a sensitive preview in place', async () => {
    const article = { ...articles[0], title: 'Reporting on sexual violence' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [article] }))));
    renderList();
    const reveal = await screen.findByRole('button', { name: 'Show article' });
    expect(screen.queryByText(article.title)).not.toBeInTheDocument();
    fireEvent.click(reveal);
    expect(screen.getByText(article.title)).toBeVisible();
  });

  it('keeps Create reachable when there are no articles yet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"items":[]}', { status: 200 })));
    renderList();
    expect(await screen.findByText('No articles yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Write an article' })).toHaveAttribute('href', '/articles/new');
  });

  it('loads older articles by cursor and retries a failed page without losing the first', async () => {
    const first = { items: articles, next_cursor: 'page/2+test' };
    const second = { items: [{ ...articles[0], id: '2_v3', title: 'An older article' }], next_cursor: null };
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json(first))
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(Response.json(second));
    vi.stubGlobal('fetch', request);
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /load more/i }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(articles[0].title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('An older article')).toBeInTheDocument();
    expect(screen.getAllByTestId('article-preview-large')).toHaveLength(2);
    expect(request.mock.calls[1][0]).toContain('cursor=page%2F2%2Btest');
    expect(request.mock.calls[2][0]).toBe(request.mock.calls[1][0]);
    await waitFor(() => expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument());
  });

  it('shows an unavailable endpoint as an error instead of an empty catalog', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 404 })));
    renderList();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No articles yet.')).not.toBeInTheDocument();
  });

  it('merges mined posts and edits without duplicating the indexed original', async () => {
    const reference = `ipfs:superhero:articles:bafy${'a'.repeat(55)}`;
    const post = { sender_address: articles[0].author_address, media: [reference] };
    pending.mockReturnValue([
      { ...post, id: '10_v3', content: 'New article' },
      {
        ...post, id: '9_v3', content: 'Updated title', media: [reference, 'article-edit:7_v3'],
      },
      { ...post, id: '7_v3', content: 'Stale draft' },
    ]);
    renderList();
    expect(await screen.findByText('New article')).toBeInTheDocument();
    expect(screen.getByText('Updated title').closest('a')).toHaveAttribute('href', '/articles/7_v3');
    expect(screen.getAllByTestId('article-preview-large')).toHaveLength(2);
    expect(screen.queryByText('Stale draft')).not.toBeInTheDocument();
  });
});
