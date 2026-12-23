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
import { CONFIG } from '@/config';
import { changeLanguage } from '@/i18n';
import ArticleEditor from '../ArticleEditor';
import { readDraft } from '../drafts';
import type { Article } from '../types';

const CID = `bafy${'b'.repeat(55)}`;
const COVER = `ipfs:superhero:images:bafy${'c'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  account: 'ak_writer' as string | undefined,
  track: vi.fn(),
  insert: vi.fn(),
  fetchArticle: vi.fn(),
  config: vi.fn(),
  pin: vi.fn(),
  post: vi.fn(),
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
vi.mock('@/features/profile-images/useImageSession', () => ({
  useImageSession: () => ({
    authenticate: mocks.authenticate, current: { current: mocks.account },
  }),
}));
vi.mock('../api', async (original) => ({
  ...await original<typeof import('../api')>(),
  fetchArticle: mocks.fetchArticle,
  fetchArticlesConfig: mocks.config,
  pinArticleDocument: mocks.pin,
}));
vi.mock('@/features/social/utils/pendingPosts', () => ({
  trackPublishedPost: mocks.track, insertPostIntoFeeds: mocks.insert, pendingPosts: () => [],
}));
vi.mock('../share-post', () => ({ postArticle: mocks.post }));
vi.mock('../CoverField', () => ({
  CoverField: ({ value }: { value: string | null }) => <div data-testid="cover-field">{value ?? 'no cover'}</div>,
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect Wallet</button>,
}));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: undefined }) }));

const stored: Article = {
  id: '77_v3',
  title: 'What we learned in month one',
  excerpt: 'Forty stalls and one token.',
  body: 'Forty stalls and one token.\n\n## Start with people',
  cover: COVER,
  authorAddress: 'ak_writer',
  publishedAt: '2026-12-01T10:00:00.000Z',
  readingMinutes: 1,
  postId: '77_v3',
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

const confirmPublish = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^(Publish|Save changes)$/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Publish this article?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
};

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  changeLanguage('en');
  vi.clearAllMocks();
  mocks.account = 'ak_writer';
  wallet = createSigningSdk('ak_writer');
  mocks.authenticate.mockResolvedValue({ token: 'session', address: 'ak_writer', expiresAt: Date.now() + 60000 });
  mocks.fetchArticle.mockResolvedValue(stored);
  mocks.config.mockResolvedValue({ enabled: true, network: CONFIG.NETWORK });
  mocks.pin.mockImplementation(async (input) => ({
    cid: CID,
    reference: `ipfs:superhero:articles:${CID}`,
    content: `${input.title}\n\nexcerpt`,
    media: [`ipfs:superhero:articles:${CID}`, ...(input.supersedes ? [`article-edit:${input.supersedes}`] : [])],
  }));
  mocks.post.mockResolvedValue({ postId: '901_v3', hash: 'th_published' });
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
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('saves a draft in this browser only, with no request and no post', async () => {
    renderAt('/articles/new');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft idea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved in this browser. Only you can see it.')).toBeInTheDocument();
    expect(readDraft('ak_writer')).toMatchObject({ title: 'Draft idea', body: '', cover: null });
    expect(mocks.authenticate).not.toHaveBeenCalled();
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('reopens the saved draft', async () => {
    window.localStorage.setItem('articles:draft:ak_writer:new', JSON.stringify({ title: 'Kept', body: 'Body', cover: COVER }));
    renderAt('/articles/new');
    expect(screen.getByLabelText('Title')).toHaveValue('Kept');
    expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue('Body');
    expect(screen.getByTestId('cover-field')).toHaveTextContent(COVER);
  });

  it('publishes: pins the document, then signs one post with exactly the returned text and media', async () => {
    renderAt('/articles/new');
    fill('  Free to read  ', 'Body text here.');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await confirmPublish();
    expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
    expect(mocks.pin).toHaveBeenCalledWith({
      title: 'Free to read', body: 'Body text here.', cover: null, language: 'en', supersedes: null,
    }, 'session');
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith(expect.objectContaining({ address: 'ak_writer' }), expect.objectContaining({
      content: 'Free to read\n\nexcerpt',
      media: [`ipfs:superhero:articles:${CID}`],
    }));
    expect(screen.getByRole('link', { name: 'View article' })).toHaveAttribute('href', '/articles/901_v3');
    expect(screen.getByRole('link', { name: 'View post' })).toHaveAttribute('href', '/post/901');
    expect(readDraft('ak_writer')).toBeNull();
    expect(mocks.track).toHaveBeenCalledWith(expect.objectContaining({
      txHash: 'th_published',
      post: expect.objectContaining({ id: '901_v3', sender_address: 'ak_writer' }),
    }));
    expect(mocks.track.mock.calls[0][0].post).not.toHaveProperty('body');
    expect(mocks.insert).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft and posts nothing when the document cannot be pinned', async () => {
    mocks.pin.mockRejectedValue(new Error('Media host unavailable'));
    renderAt('/articles/new');
    fill('Title', 'Body');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Media host unavailable');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(readDraft('ak_writer')).toMatchObject({ title: 'Title' });
  });

  it('does not publish while the API has publishing switched off', async () => {
    mocks.config.mockResolvedValue({ enabled: false });
    renderAt('/articles/new');
    fill('Title', 'Body');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Publishing is unavailable right now.');
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('asks no other account to sign the post when the wallet switches', async () => {
    const pin = mocks.pin.getMockImplementation()!;
    mocks.pin.mockImplementation(async (input) => { wallet.switchTo('ak_other'); return pin(input); });
    mocks.post.mockImplementation(async (sdk) => { await requestSignature(sdk); return { postId: '901_v3' }; });
    renderAt('/articles/new');
    fill('Title', 'Body');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your wallet is using another account.');
    expect(wallet.prompts).toEqual([]);
  });

  it('does not publish while the wallet is on another account', async () => {
    wallet.switchTo('ak_other');
    renderAt('/articles/new');
    fill('Title', 'Body');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your wallet is using another account.');
    expect(mocks.pin).not.toHaveBeenCalled();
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
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your wallet is using another account.');
    expect(mocks.pin).not.toHaveBeenCalled();
  });

  it('publishes an edit as a new version that supersedes the article', async () => {
    renderAt('/articles/77_v3/edit');
    expect(await screen.findByDisplayValue(stored.title)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue(stored.body);
    expect(screen.getByTestId('cover-field')).toHaveTextContent(COVER);
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New title' } });
    await confirmPublish();
    expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
    expect(mocks.pin).toHaveBeenCalledWith(expect.objectContaining({ title: 'New title', cover: COVER, supersedes: '77_v3' }), 'session');
    expect(mocks.post).toHaveBeenCalledWith(expect.objectContaining({ address: 'ak_writer' }), expect.objectContaining({
      media: [`ipfs:superhero:articles:${CID}`, 'article-edit:77_v3'],
    }));
    expect(screen.getByRole('link', { name: 'View article' })).toHaveAttribute('href', '/articles/77_v3');
    expect(screen.getByRole('link', { name: 'View post' })).toHaveAttribute('href', '/post/77');
    expect(mocks.track.mock.calls[0][0]).toMatchObject({
      articleId: '77_v3', post: { id: '901_v3' },
    });
    expect(mocks.insert).not.toHaveBeenCalled();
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
    renderAt('/articles/77_v3/edit');
    expect(await screen.findByRole('heading', { name: 'You can\'t edit this article' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
  });

  it('saves the latest keystrokes on navigation and clears an emptied draft', () => {
    const first = renderAt('/articles/new');
    fill('New title', 'The latest words');
    first.unmount();
    expect(readDraft('ak_writer')?.body).toBe('The latest words');
    const next = renderAt('/articles/new');
    fill('', '');
    next.unmount();
    expect(readDraft('ak_writer')).toBeNull();
  });

  it('does not cache a publication or discard the draft on a rejected signature', async () => {
    mocks.post.mockRejectedValueOnce(new Error('Declined'));
    renderAt('/articles/new');
    fill('My title', 'Still writing');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Declined');
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(readDraft('ak_writer')?.body).toBe('Still writing');
  });

  it('stops before wallet authentication if the API is on a different network', async () => {
    mocks.config.mockResolvedValueOnce({ enabled: true, network: 'other' });
    renderAt('/articles/new');
    fill('Title', 'Text');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Publishing is unavailable');
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });

  it('rejects a session for a different writer before pinning', async () => {
    mocks.authenticate.mockResolvedValueOnce({ token: 'other', address: 'ak_other' });
    renderAt('/articles/new');
    fill('Title', 'Text');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your wallet is using another account');
    expect(mocks.pin).not.toHaveBeenCalled();
  });
});
