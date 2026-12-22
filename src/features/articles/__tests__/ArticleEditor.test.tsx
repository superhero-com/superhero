import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createSigningSdk, requestSignature } from '@/__tests__/helpers/signingSdk';
import { changeLanguage } from '@/i18n';
import ArticleEditor from '../ArticleEditor';
import type { Article } from '../types';

const mocks = vi.hoisted(() => ({
  account: 'ak_writer' as string | undefined,
  fetchArticle: vi.fn(),
  createArticle: vi.fn(),
  updateArticle: vi.fn(),
  deleteArticle: vi.fn(),
  share: vi.fn(),
  authenticate: vi.fn(),
}));

let wallet: ReturnType<typeof createSigningSdk>;

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: mocks.account,
    sdk: wallet.sdk,
    isActiveAccount: (address: string) => address === mocks.account,
  }),
}));
vi.mock('../use-article-session', () => ({
  useArticleSession: () => ({ authenticate: mocks.authenticate, activeAccount: mocks.account }),
}));
vi.mock('../api', async (original) => ({
  ...await original<typeof import('../api')>(),
  fetchArticle: mocks.fetchArticle,
  createArticle: mocks.createArticle,
  updateArticle: mocks.updateArticle,
  deleteArticle: mocks.deleteArticle,
}));
vi.mock('../share-post', async (original) => ({
  ...await original<typeof import('../share-post')>(),
  shareArticlePost: mocks.share,
}));
vi.mock('../CoverField', () => ({
  CoverField: ({ value }: { value: string | null }) => <div data-testid="cover-field">{value ?? 'no cover'}</div>,
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect Wallet</button>,
}));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));

const stored: Article = {
  id: 'market-month-one',
  title: 'What we learned in month one',
  excerpt: 'Forty stalls and one token.',
  body: 'Forty stalls and one token.\n\n## Start with people',
  coverUrl: 'https://images.example/cover.webp',
  authorAddress: 'ak_writer',
  publishedAt: '2026-12-01T10:00:00.000Z',
  readingMinutes: 1,
  postId: '77_v3',
  status: 'published',
};

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const renderAt = (path: string) => render(
  <HelmetProvider>
    <QueryClientProvider client={client()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/articles/new" element={<ArticleEditor />} />
          <Route path="/articles/:id/edit" element={<ArticleEditor />} />
          <Route path="/articles" element={<p>Articles list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  </HelmetProvider>,
);

const fill = (title: string, body: string) => {
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: title } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Article' }), { target: { value: body } });
};

beforeEach(() => {
  window.scrollTo = vi.fn();
  changeLanguage('en');
  vi.clearAllMocks();
  mocks.account = 'ak_writer';
  wallet = createSigningSdk('ak_writer');
  const expiresAt = Date.now() + 60000;
  mocks.authenticate.mockResolvedValue({ token: 'session', address: 'ak_writer', expiresAt });
  mocks.fetchArticle.mockResolvedValue(stored);
  mocks.createArticle.mockImplementation(async (input) => ({
    ...stored,
    id: 'new-article',
    title: input.title,
    body: input.body,
    coverUrl: input.cover_url ?? undefined,
    status: input.status,
    postId: undefined,
  }));
  mocks.updateArticle.mockImplementation(async (id, input) => ({
    ...stored,
    id,
    ...(input.post_id ? { postId: input.post_id } : {}),
    ...(input.title ? { title: input.title } : {}),
  }));
  mocks.share.mockResolvedValue({ postId: '901_v3' });
  mocks.deleteArticle.mockResolvedValue(undefined);
});

describe('ArticleEditor', () => {
  it('asks to connect a wallet before writing', () => {
    mocks.account = undefined;
    renderAt('/articles/new');
    expect(screen.getByRole('heading', { name: 'Connect your wallet to write' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Wallet' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
  });

  it('sets its own page title and keeps the editor out of search', async () => {
    renderAt('/articles/new');
    await waitFor(() => expect(document.title).toBe('Write an article – Superhero'));
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toMatch(/noindex/);
  });

  it('counts title characters and reading time while you type', () => {
    renderAt('/articles/new');
    expect(screen.getByText('0/120')).toBeInTheDocument();
    fill('Hello', Array.from({ length: 420 }, () => 'word').join(' '));
    expect(screen.getByText('5/120')).toBeInTheDocument();
    expect(screen.getByText(/2 min read · 420 words/)).toBeInTheDocument();
  });

  it('needs a title and a body to publish and calls nothing until they are there', () => {
    renderAt('/articles/new');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(screen.getByText('Add a title.')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Title')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'A title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(screen.getByText('Write something before you publish.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.createArticle).not.toHaveBeenCalled();
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it('saves a draft without making a post', async () => {
    renderAt('/articles/new');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft idea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(mocks.createArticle).toHaveBeenCalledWith(
      {
        title: 'Draft idea', body: '', cover_url: null, status: 'draft',
      },
      'session',
      'ak_writer',
    ));
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it('publishes after confirming, makes the sharing post and links it to the article', async () => {
    renderAt('/articles/new');
    fill('  Free to read  ', 'Body text here.');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish this article?' });
    expect(mocks.createArticle).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
    expect(mocks.createArticle).toHaveBeenCalledWith(
      {
        title: 'Free to read', body: 'Body text here.', cover_url: null, status: 'published',
      },
      'session',
      'ak_writer',
    );
    expect(mocks.share).toHaveBeenCalledWith(expect.objectContaining({ address: 'ak_writer' }), expect.stringMatching(/^Free to read\n\nhttp.*\/articles\/new-article$/));
    expect(mocks.updateArticle).toHaveBeenCalledWith('new-article', { post_id: '901_v3' }, 'session', 'ak_writer');
    expect(screen.getByRole('link', { name: 'View article' })).toHaveAttribute('href', '/articles/new-article');
    expect(screen.getByRole('link', { name: 'View post' })).toHaveAttribute('href', '/post/901');
  });

  it('says the article is live when only the sharing post fails', async () => {
    mocks.share.mockRejectedValue(new Error('Rejected by user'));
    renderAt('/articles/new');
    fill('Title', 'Body');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your article is published, but the post didn\'t go out.');
  });

  it('asks no other account to sign the sharing post when the wallet switches', async () => {
    const create = mocks.createArticle.getMockImplementation()!;
    mocks.createArticle.mockImplementation(async (input) => {
      wallet.switchTo('ak_other');
      return create(input);
    });
    mocks.share.mockImplementation(async (sdk) => { await requestSignature(sdk); return { postId: '901_v3' }; });
    renderAt('/articles/new');
    fill('Title', 'Body');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your article is published, but the post didn\'t go out.');
    expect(wallet.prompts).toEqual([]);
  });

  it('does not publish while the wallet is on another account', async () => {
    wallet.switchTo('ak_other');
    renderAt('/articles/new');
    fill('Title', 'Body');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your wallet is using another account.');
    expect(mocks.createArticle).not.toHaveBeenCalled();
  });

  it.each([
    ['the wallet switches', () => { wallet.switchTo('ak_other'); }],
    // The SDK of an in-page or deep-link wallet still has the account then.
    ['the user signs out', () => { mocks.account = undefined; }],
  ])('does not publish when %s during the sign-in', async (_event, happen) => {
    const session = await mocks.authenticate();
    mocks.authenticate.mockImplementation(async () => { happen(); return session; });
    renderAt('/articles/new');
    fill('Title', 'Body');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your wallet is using another account.');
    expect(mocks.createArticle).not.toHaveBeenCalled();
  });

  it('prefills the edit form for the writer and saves changes without a new post', async () => {
    renderAt('/articles/market-month-one/edit');
    expect(await screen.findByDisplayValue(stored.title)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue(stored.body);
    expect(screen.getByTestId('cover-field')).toHaveTextContent(stored.coverUrl!);
    expect(screen.getByText('Published')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();
    expect(mocks.updateArticle).toHaveBeenCalledWith('market-month-one', expect.objectContaining({ title: 'New title', status: 'published' }), 'session', 'ak_writer');
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it('shows the preview tab with the same safe Markdown as the reader', async () => {
    renderAt('/articles/new');
    fill('Title', '## Heading\n\n[bad](javascript:alert(1)) <script>alert(1)</script>');
    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    expect(screen.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { level: 2, name: 'Heading' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'bad' })).not.toBeInTheDocument();
    expect(document.querySelector('.article-editor__preview script')).toBeNull();
  });

  it('only lets the writer edit', async () => {
    mocks.account = 'ak_someone_else';
    renderAt('/articles/market-month-one/edit');
    expect(await screen.findByRole('heading', { name: 'You can\'t edit this article' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('deletes after confirming and goes back to the list', async () => {
    renderAt('/articles/market-month-one/edit');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this article?' });
    expect(dialog).toHaveTextContent('The post that shared it stays in the feed');
    expect(mocks.deleteArticle).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete article' }));
    expect(await screen.findByText('Articles list')).toBeInTheDocument();
    expect(mocks.deleteArticle).toHaveBeenCalledWith('market-month-one', 'session');
  });
});
