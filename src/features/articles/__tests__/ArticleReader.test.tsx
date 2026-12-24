import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import ArticleReader from '../ArticleReader';

const openModal = vi.fn();
vi.mock('@/hooks/useModal', () => ({ useModal: () => ({ openModal }) }));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: 'writer.chain' }) }));

const IMAGE = `ipfs:superhero:images:bafy${'d'.repeat(55)}`;
const article = {
  id: '1_v3',
  title: 'Free to read, paid by tips',
  body: `Intro paragraph.\n\n## Why\n\nSee [docs](https://docs.example/a) and [bad](javascript:alert(1)).\n\n<script>alert(1)</script>\n\n![pic](http://insecure.example/p.png)\n\n![kept](${IMAGE})`,
  author_address: 'ak_2maRHR7dpLyGUe7YLXyVKEc116SJe4zpQCQNTmUvmFpJhd1gs3',
  published_at: '2026-12-07T09:30:00.000Z',
  post_id: '1_v3',
};

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const renderAt = (path: string) => render(
  <HelmetProvider>
    <QueryClientProvider client={newClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/articles/:id" element={<ArticleReader />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>
  </HelmetProvider>,
);

beforeEach(() => {
  window.scrollTo = vi.fn();
  changeLanguage('en');
  openModal.mockReset();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => (
    String(input).endsWith('/api/articles/1_v3')
      ? new Response(JSON.stringify(article), { status: 200 })
      : new Response('{}', { status: 404 }))));
});

describe('ArticleReader', () => {
  it('opens at the top of the page', async () => {
    renderAt('/articles/1_v3');
    expect(await screen.findByRole('heading', { level: 1, name: article.title })).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('renders the article with safe Markdown only', async () => {
    const { container } = renderAt('/articles/1_v3');
    expect(await screen.findByRole('heading', { level: 1, name: article.title })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Why' })).toBeInTheDocument();
    expect(screen.getByText('writer.chain')).toBeInTheDocument();
    expect(screen.getByText('Free to read')).toBeInTheDocument();
    expect(screen.getByText('1 min read')).toBeInTheDocument();
    const docs = screen.getByRole('link', { name: 'docs' });
    expect(docs).toHaveAttribute('href', 'https://docs.example/a');
    expect(docs).toHaveAttribute('rel', 'noopener noreferrer nofollow ugc');
    expect(screen.queryByRole('link', { name: 'bad' })).not.toBeInTheDocument();
    expect(container.querySelector('.article-reader__body script')).toBeNull();
    expect(screen.queryByText(/<script>/)).not.toBeInTheDocument();
    // Only article image references render; any other image source is dropped.
    const images = container.querySelectorAll('.article-reader__body img');
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute('src')).toMatch(new RegExp(`/images/bafy${'d'.repeat(55)}/image\\.webp$`));
  });

  it('says when the article was edited, to readers and to search engines', async () => {
    const updatedAt = '2026-12-08T10:00:00.000Z';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...article, edited: true, updated_at: updatedAt })));
    renderAt('/articles/1_v3');
    expect(await screen.findByText('Edited December 8, 2026')).toHaveAttribute('datetime', updatedAt);
    await waitFor(() => {
      const jsonLd = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '{}';
      expect(JSON.parse(jsonLd)).toMatchObject({
        datePublished: article.published_at, dateModified: updatedAt,
      });
    });
  });

  it('tips the writer on the post that shared the article and links to its replies', async () => {
    renderAt('/articles/1_v3');
    expect(await screen.findByText('Liked it? Tip the writer directly. 100% goes to them, no middleman.'))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tip the writer' }));
    expect(openModal).toHaveBeenCalledWith({
      name: 'tip',
      props: { toAddress: article.author_address, payload: 'TIP_POST:1_v3' },
    });
    expect(screen.getByRole('link', { name: 'Replies' })).toHaveAttribute('href', '/post/1');
  });

  it('says when an article does not exist', async () => {
    renderAt('/articles/missing');
    expect(await screen.findByRole('heading', { name: 'Article not found' })).toBeInTheDocument();
    const status = screen.getByRole('heading', { name: 'Article not found' }).parentElement!;
    expect(within(status).getByRole('link', { name: 'All articles' })).toHaveAttribute('href', '/articles');
  });

  it('does not call the API for an invalid id', async () => {
    renderAt('/articles/bad%20id');
    expect(await screen.findByRole('heading', { name: 'Article not found' })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});
