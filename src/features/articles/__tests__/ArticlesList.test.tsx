import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import ArticlesList from '../ArticlesList';

vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));

const articles = [{
  id: 'free-to-read',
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
  window.scrollTo = vi.fn();
  changeLanguage('en');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: articles }), { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe('ArticlesList', () => {
  it('has the Shorts-style toolbar: title on the left, Create on the right', async () => {
    renderList();
    expect(screen.getByRole('heading', { level: 1, name: 'Articles' })).toBeInTheDocument();
    const create = screen.getByRole('link', { name: 'Write an article' });
    expect(create).toHaveAttribute('href', '/articles/new');
    expect(create).toHaveTextContent('Create');
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/');
    expect(await screen.findByRole('heading', { level: 2, name: articles[0].title })).toBeInTheDocument();
  });

  it('keeps Create reachable when there are no articles yet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"items":[]}', { status: 200 })));
    renderList();
    expect(await screen.findByText('No articles yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Write an article' })).toHaveAttribute('href', '/articles/new');
  });
});
