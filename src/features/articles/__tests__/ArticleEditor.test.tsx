import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createSigningSdk, requestSignature } from '@/__tests__/helpers/signingSdk';
import { CONFIG } from '@/config';
import { changeLanguage } from '@/i18n';
import { saveSentCall, SendOnceError } from '@/libs/sendOnce';
import ArticleEditor from '../ArticleEditor';
import { ArticleNotFoundError, ArticleRequestError } from '../api';
import { readDraft, writeDraft } from '../drafts';
import { sentArticleKey } from '../share-post';
import type { Article } from '../types';

const CID = `bafy${'b'.repeat(55)}`;
const COVER = `ipfs:superhero:images:bafy${'c'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  account: 'ak_writer' as string | undefined,
  track: vi.fn(),
  insert: vi.fn(),
  fetchArticle: vi.fn(),
  fetchSummary: vi.fn(),
  upload: vi.fn(),
  config: vi.fn(),
  pin: vi.fn(),
  send: vi.fn(),
  observe: vi.fn(),
  staticAeSdk: { api: {} },
  authenticate: vi.fn(),
}));

let wallet: ReturnType<typeof createSigningSdk>;

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: mocks.account,
    sdk: wallet.sdk,
    staticAeSdk: mocks.staticAeSdk,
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
  fetchArticleSummary: mocks.fetchSummary,
  fetchArticlesConfig: mocks.config,
  pinArticleDocument: mocks.pin,
}));
vi.mock('@/features/social/utils/pendingPosts', () => ({
  trackPublishedPost: mocks.track, insertPostIntoFeeds: mocks.insert, pendingPosts: () => [],
}));
vi.mock('../share-post', async (original) => ({
  ...await original<typeof import('../share-post')>(), sendArticle: mocks.send,
}));
vi.mock('@/libs/sentTransaction', async (original) => ({
  ...await original<typeof import('@/libs/sentTransaction')>(), observeTransaction: mocks.observe,
}));
vi.mock('../cover-upload', () => ({ uploadArticleImage: mocks.upload }));
vi.mock('@/features/social/utils/postImages', async (original) => ({
  ...await original<typeof import('@/features/social/utils/postImages')>(),
  compressPostImage: async (file: File) => file,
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
  id: '77_v3',
  title: 'What we learned in month one',
  excerpt: 'Forty stalls and one token.',
  body: 'Forty stalls and one token.\n\n## Start with people',
  cover: COVER,
  authorAddress: 'ak_writer',
  publishedAt: '2026-12-01T10:00:00.000Z',
  readingMinutes: 1,
  postId: '77_v3',
  reference: `ipfs:superhero:articles:bafy${'1'.repeat(55)}`,
};
const newer: Article = {
  ...stored,
  title: 'Month two',
  body: 'A new beginning',
  reference: `ipfs:superhero:articles:bafy${'2'.repeat(55)}`,
  updatedAt: '2026-12-20T10:00:00.000Z',
};
const versionOf = (article: Article) => ({
  reference: article.reference!, time: Date.parse(article.updatedAt ?? article.publishedAt),
});

let client: QueryClient;

const screenAt = (path: string) => (
  <HelmetProvider>
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/articles/new" element={<ArticleEditor />} />
          <Route path="/articles/:id/edit" element={<ArticleEditor />} />
          <Route path="/articles" element={<p>Articles list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  </HelmetProvider>
);

const renderAt = (path: string) => render(screenAt(path));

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
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  changeLanguage('en');
  vi.clearAllMocks();
  mocks.account = 'ak_writer';
  wallet = createSigningSdk('ak_writer');
  mocks.authenticate.mockResolvedValue({ token: 'session', address: 'ak_writer', expiresAt: Date.now() + 60000 });
  mocks.fetchArticle.mockResolvedValue(stored);
  mocks.fetchSummary.mockImplementation(async (id) => ({
    ...await mocks.fetchArticle(id), body: undefined,
  }));
  mocks.config.mockResolvedValue({ enabled: true, network: CONFIG.NETWORK });
  mocks.pin.mockImplementation(async (input) => ({
    cid: CID,
    reference: `ipfs:superhero:articles:${CID}`,
    content: `${input.title}\n\nexcerpt`,
    media: [`ipfs:superhero:articles:${CID}`, ...(input.supersedes ? [`article-edit:${input.supersedes}`] : [])],
  }));
  mocks.send.mockImplementation(async (_sdk, account, details) => saveSentCall({
    key: sentArticleKey(account, details.edited?.id),
    details,
    account,
    networkId: CONFIG.NETWORK,
    contractAddress: CONFIG.CONTRACT_V3_ADDRESS,
    hash: 'th_published',
    nonce: 1,
    ttl: 30,
  }));
  mocks.observe.mockResolvedValue({
    state: 'confirmed',
    receipt: {
      returnType: 'ok',
      returnValue: new ContractByteArrayEncoder().encodeWithType(901n, new TypeResolver().resolveType('int')),
    },
  });
});

describe('ArticleEditor', () => {
  it('lets a guest write, preview and save without authenticating or sending', () => {
    mocks.account = undefined;
    const view = renderAt('/articles/new');
    fill('Live this week', 'A **new** gig');
    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    expect(screen.getByText('new')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(readDraft('guest')?.title).toBe('Live this week');
    expect(screen.getByRole('button', { name: 'Connect Wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    fireEvent.submit(view.container.querySelector('form')!);
    expect(mocks.authenticate).not.toHaveBeenCalled();
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    view.unmount();
    renderAt('/articles/new');
    expect(screen.getByLabelText('Title')).toHaveValue('Live this week');
  });

  it('keeps typing when a wallet connects before autosave and still waits for Publish', () => {
    mocks.account = undefined;
    const view = renderAt('/articles/new');
    fill('Hello', 'Latest words');
    mocks.account = 'ak_writer';
    view.rerender(screenAt('/articles/new'));
    expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue('Latest words');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(readDraft('ak_writer')?.body).toBe('Latest words');
    expect(readDraft('guest')).toBeNull();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('offers both drafts when the writer already has a different article', () => {
    writeDraft('ak_writer', undefined, { title: 'Old', body: 'Keep me', cover: null });
    mocks.account = undefined;
    const view = renderAt('/articles/new');
    fill('New', 'From the browser');
    mocks.account = 'ak_writer';
    view.rerender(screenAt('/articles/new'));
    expect(screen.getByRole('button', { name: /Wallet draft.*Old/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Browser draft.*New/ }));
    expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue('From the browser');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(readDraft('ak_writer')?.body).toBe('Keep me');
    expect(readDraft('guest')?.body).toBe('From the browser');
  });

  it('still requires the original wallet for edits', () => {
    mocks.account = undefined;
    renderAt('/articles/77_v3/edit');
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
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('saves the text of a draft in this browser, with no request and no post', async () => {
    renderAt('/articles/new');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft idea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/^Draft text saved in this browser\. Images you added are already online/)).toBeInTheDocument();
    expect(readDraft('ak_writer')).toMatchObject({ title: 'Draft idea', body: '', cover: null });
    expect(mocks.authenticate).not.toHaveBeenCalled();
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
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
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ address: 'ak_writer' }), 'ak_writer', expect.objectContaining({
      document: {
        reference: `ipfs:superhero:articles:${CID}`,
        content: 'Free to read\n\nexcerpt',
        media: [`ipfs:superhero:articles:${CID}`],
      },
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

  it('offers a local download if the browser cannot save the draft', () => {
    const view = renderAt('/articles/new');
    fill('Title', 'Keep my text');
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private storage details');
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
      expect(screen.getByRole('alert')).toHaveTextContent('couldn’t save this draft');
      expect(screen.getByRole('button', { name: 'Download draft' })).toBeEnabled();
      expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue('Keep my text');
      expect(mocks.authenticate).not.toHaveBeenCalled();
    } finally {
      blocked.mockRestore();
      view.unmount();
    }
  });

  it.each([
    [429, 'Upload limit reached'],
    [400, 'Check your article and images'],
    [503, 'The article couldn’t be uploaded'],
  ] as const)('explains upload failure %s without exposing raw errors', async (status, copy) => {
    mocks.pin.mockRejectedValueOnce(new ArticleRequestError('raw API response', status));
    renderAt('/articles/new');
    fill('Title', 'Body');
    await confirmPublish();
    const reason = await screen.findByRole('alert');
    expect(reason).toHaveTextContent(copy);
    expect(reason).not.toHaveTextContent('raw API response');
    expect(readDraft('ak_writer')?.body).toBe('Body');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('keeps the draft and posts nothing when the document cannot be pinned', async () => {
    mocks.pin.mockRejectedValue(new Error('Media host unavailable'));
    renderAt('/articles/new');
    fill('Title', 'Body');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('The article couldn’t be uploaded.');
    expect(mocks.send).not.toHaveBeenCalled();
    expect(readDraft('ak_writer')).toMatchObject({ title: 'Title' });
  });

  it('does not publish while the API has publishing switched off', async () => {
    mocks.config.mockResolvedValue({ enabled: false });
    renderAt('/articles/new');
    fill('Title', 'Body');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('Publishing is unavailable right now.');
    expect(mocks.pin).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('asks no other account to sign the post when the wallet switches', async () => {
    const pin = mocks.pin.getMockImplementation()!;
    mocks.pin.mockImplementation(async (input) => { wallet.switchTo('ak_other'); return pin(input); });
    mocks.send.mockImplementation((sdk) => requestSignature(sdk));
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
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ address: 'ak_writer' }), 'ak_writer', expect.objectContaining({
      document: expect.objectContaining({
        media: [`ipfs:superhero:articles:${CID}`, 'article-edit:77_v3'],
      }),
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
    expect(document.querySelector('.article-editor__preview')).toBeEmptyDOMElement();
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
    mocks.send.mockRejectedValueOnce(new Error('Declined'));
    renderAt('/articles/new');
    fill('My title', 'Still writing');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('You cancelled the wallet request.');
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(readDraft('ak_writer')?.body).toBe('Still writing');
  });

  describe('until the network confirms the post', () => {
    const confirmed = () => mocks.observe.getMockImplementation()!;
    const WAITING = 'Sent. Waiting for the network to confirm it. You can leave this page.';
    const afterCheck = () => act(() => vi.advanceTimersByTimeAsync(3000));
    const publishUnconfirmed = async () => {
      const confirm = confirmed();
      mocks.observe.mockResolvedValue({ state: 'pending' });
      const view = renderAt('/articles/new');
      fill('Title', 'Text');
      await confirmPublish();
      expect(await screen.findByText(WAITING)).toBeInTheDocument();
      return {
        ...view,
        confirm: () => {
          mocks.observe.mockImplementation(confirm);
          return afterCheck();
        },
      };
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      return () => { vi.useRealTimers(); };
    });

    it('lets nothing be published again, also after a reload', async () => {
      const { unmount, confirm } = await publishUnconfirmed();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
      unmount();

      renderAt('/articles/new');
      expect(screen.getByText(WAITING)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
      expect(screen.getByLabelText('Title')).toHaveValue('Title');

      await confirm();
      expect(screen.getByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
      expect(readDraft('ak_writer')).toBeNull();
      expect(mocks.send).toHaveBeenCalledOnce();
    });

    it('leaves no draft behind when the page opens after it was confirmed', async () => {
      const details = {
        title: 'Title', body: 'Text', cover: null, document: { reference: '', content: 'Title', media: [] }, sentAt: '2026-12-24T10:00:00.000Z',
      };
      writeDraft('ak_writer', undefined, details);
      await mocks.send(wallet.sdk, 'ak_writer', details);

      const { unmount } = renderAt('/articles/new');
      expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
      unmount();

      expect(readDraft('ak_writer')).toBeNull();
    });

    it('still shows the article in the feeds when the writer left the page', async () => {
      const { unmount, confirm } = await publishUnconfirmed();
      unmount();

      await confirm();

      expect(mocks.insert).toHaveBeenCalledOnce();
      expect(mocks.track).toHaveBeenCalledWith(expect.objectContaining({ txHash: 'th_published' }));
      expect(readDraft('ak_writer')).toBeNull();
    });

    it.each([
      ['expired', 'The post was not confirmed in time'],
      ['superseded', 'Another transaction from your account took its place'],
      ['reverted', 'The network refused the post'],
    ])('opens the form again, with the draft, when the post is %s', async (state, message) => {
      await publishUnconfirmed();

      mocks.observe.mockResolvedValue({ state });
      await afterCheck();

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(message);
      expect(vi.mocked(alert.scrollIntoView).mock.contexts).toEqual([alert]);
      expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
      expect(readDraft('ak_writer')).toMatchObject({ title: 'Title', body: 'Text' });
      expect(mocks.track).not.toHaveBeenCalled();
    });

    it('says what became of a post that failed after the writer left the page', async () => {
      const { unmount } = await publishUnconfirmed();
      unmount();
      mocks.observe.mockResolvedValue({ state: 'expired' });
      await afterCheck();

      renderAt('/articles/new');
      expect(await screen.findByRole('alert')).toHaveTextContent('The post was not confirmed in time');
      expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
      expect(screen.getByLabelText('Title')).toHaveValue('Title');
    });

    it('shows an article in the feeds that the wallet signed after the writer left', async () => {
      const send = mocks.send.getMockImplementation()!;
      let sign: () => void = () => {};
      mocks.send.mockImplementation(async (...args) => {
        await new Promise<void>((resolve) => { sign = resolve; });
        return send(...args);
      });
      const { unmount } = renderAt('/articles/new');
      fill('Title', 'Text');
      await confirmPublish();
      await waitFor(() => expect(mocks.send).toHaveBeenCalled());
      unmount();

      sign();

      await waitFor(() => expect(mocks.insert).toHaveBeenCalledOnce());
      expect(readDraft('ak_writer')).toBeNull();
    });

    it('keeps its own text when another tab published a different one', async () => {
      const save = mocks.send.getMockImplementation()!;
      mocks.send.mockImplementation(async (sdk, account, details) => {
        await save(sdk, account, {
          ...details, title: 'Other', body: 'Other text', document: { ...details.document, content: 'Other\n\nOther text' },
        });
        throw new SendOnceError('alreadySent');
      });
      const { confirm, unmount } = await publishUnconfirmed();
      await confirm();

      expect(screen.getByRole('status')).toHaveTextContent('“Other” is live.');
      expect(screen.queryByRole('heading', { name: 'Your article is live' })).toBeNull();
      expect(screen.getByLabelText('Title')).toHaveValue('Title');
      expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
      expect(mocks.insert).toHaveBeenCalledOnce();
      unmount();
      expect(readDraft('ak_writer')).toMatchObject({ title: 'Title', body: 'Text' });
    });

    it('waits for the post of another tab instead of sending its own', async () => {
      const save = mocks.send.getMockImplementation()!;
      mocks.send.mockImplementation(async (...args) => {
        await save(...args);
        throw new SendOnceError('alreadySent');
      });
      const { confirm } = await publishUnconfirmed();
      expect(screen.queryByRole('alert')).toBeNull();
      await confirm();
      expect(screen.getByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
    });
  });

  it.each([
    ['notSaved', "Your browser couldn't save the post"],
    ['refused', 'The network refused the post'],
  ] as const)('says why nothing was published (%s)', async (code, message) => {
    mocks.send.mockRejectedValue(new SendOnceError(code));
    renderAt('/articles/new');
    fill('Title', 'Text');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  });

  describe('when the article has a newer version', () => {
    const { title, body } = stored;
    const draft = { title: 'My edit', body, cover: COVER };
    const notice = () => screen.queryByText(/The published article changed after you started/);
    const open = async (shown: string) => {
      const view = renderAt('/articles/77_v3/edit');
      expect(await screen.findByDisplayValue(shown)).toBeInTheDocument();
      return view;
    };
    /** What a refetch brings while the editor is open. */
    const load = (article: Article) => act(() => { client.setQueryData(['article', '77_v3'], article); });
    const type = (value: string) => {
      fireEvent.change(screen.getByLabelText('Title'), { target: { value } });
    };

    it('says so for a draft that is older, and saves which version it started from', async () => {
      const first = await open(title);
      type('My edit');
      first.unmount();
      expect(readDraft('ak_writer', '77_v3')).toMatchObject({ title: 'My edit', base: versionOf(stored) });
      const second = await open('My edit');
      expect(notice()).toBeNull();
      second.unmount();
      mocks.fetchArticle.mockResolvedValue(newer);
      client.clear();

      await open('My edit');

      expect(notice()).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(screen.getByRole('alert')).toHaveFocus();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('keeps the draft when the writer chooses it, from then on as an edit of that version', async () => {
      writeDraft('ak_writer', '77_v3', { ...draft, base: versionOf(stored) });
      mocks.fetchArticle.mockResolvedValue(newer);
      const first = await open('My edit');
      fireEvent.click(screen.getByRole('button', { name: 'Keep my draft' }));
      expect(notice()).toBeNull();
      expect(screen.getByLabelText('Title')).toHaveFocus();
      first.unmount();

      await open('My edit');
      expect(notice()).toBeNull();
    });

    it('removes a discarded draft and shows the published version', async () => {
      writeDraft('ak_writer', '77_v3', { ...draft, base: versionOf(stored) });
      mocks.fetchArticle.mockResolvedValue(newer);
      const view = await open('My edit');
      fireEvent.click(screen.getByRole('button', { name: 'Discard my draft' }));

      expect(screen.getByLabelText('Title')).toHaveValue('Month two');
      expect(screen.getByRole('textbox', { name: 'Article' })).toHaveValue('A new beginning');
      expect(notice()).toBeNull();
      view.unmount();
      expect(readDraft('ak_writer', '77_v3')).toBeNull();
    });

    it('takes it into an untouched editor and saves no draft', async () => {
      const view = await open(title);
      await load(newer);

      expect(await screen.findByDisplayValue('Month two')).toBeInTheDocument();
      expect(notice()).toBeNull();
      view.unmount();
      expect(readDraft('ak_writer', '77_v3')).toBeNull();
    });

    it('asks before it replaces text typed in the open editor', async () => {
      await open(title);
      type('Typing');
      await load(newer);

      expect(await screen.findByText(/The published article changed after you started/)).toBeInTheDocument();
      expect(screen.getByLabelText('Title')).toHaveValue('Typing');
    });

    it('finds it before publishing, with no sign-in, and lets the writer decide', async () => {
      await open(title);
      type('My edit');
      mocks.fetchArticle.mockResolvedValue(newer);
      await confirmPublish();

      expect(await screen.findByText(/The published article changed after you started/)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
      expect(mocks.authenticate).not.toHaveBeenCalled();
      expect(mocks.pin).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Keep my draft' }));
      await confirmPublish();
      expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
      expect(mocks.pin).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'My edit' }), 'session');
    });

    it('publishes nothing when the API cannot say whether there is one', async () => {
      await open(title);
      type('My edit');
      mocks.fetchSummary.mockRejectedValue(new Error('Request failed (502)'));
      await confirmPublish();
      expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t check for a newer version.');
      expect(mocks.authenticate).not.toHaveBeenCalled();
    });

    it('leaves it to pinning to refuse an edit of an article that the API has yet to index', async () => {
      await open(title);
      type('My edit');
      mocks.fetchSummary.mockRejectedValue(new ArticleNotFoundError('77_v3'));
      mocks.pin.mockRejectedValue(new ArticleRequestError('This article is not indexed yet.', 409));
      await confirmPublish();
      expect(await screen.findByRole('alert')).toHaveTextContent('This article is not indexed yet.');
    });

    it('takes an older answer of the API for no newer version', async () => {
      client.setQueryData(['article', '77_v3'], newer);
      const first = await open('Month two');
      type('My edit');
      await load(stored);
      expect(notice()).toBeNull();
      first.unmount();

      await open('My edit');
      expect(notice()).toBeNull();
      await confirmPublish();
      expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
    });

    it('keeps the draft until its image is uploaded, which would land in the published text', async () => {
      let finish: (reference: string) => void = () => {};
      mocks.upload.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      writeDraft('ak_writer', '77_v3', { ...draft, base: versionOf(stored) });
      mocks.fetchArticle.mockResolvedValue(newer);
      await open('My edit');
      const image = new File(['x'], 'stall.png', { type: 'image/png' });
      fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [image] } });
      await waitFor(() => expect(mocks.upload).toHaveBeenCalled());
      expect(screen.getByRole('button', { name: 'Discard my draft' })).toBeDisabled();

      await act(async () => finish(COVER));
      expect(screen.getByRole('button', { name: 'Discard my draft' })).toBeEnabled();
      expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Article' }).value).toContain(`![stall](${COVER})`);
    });

    it('drops a draft with the text that was published', async () => {
      writeDraft('ak_writer', '77_v3', { title: newer.title, body: newer.body!, cover: COVER });
      mocks.fetchArticle.mockResolvedValue(newer);
      const view = await open('Month two');
      expect(notice()).toBeNull();
      view.unmount();
      expect(readDraft('ak_writer', '77_v3')).toBeNull();
    });
  });

  describe('a draft that another tab saved', () => {
    const other = { title: 'Other tab', body: 'Other text', cover: null };

    it('stays when this tab publishes its own text', async () => {
      const { send } = mocks;
      const sent = send.getMockImplementation()!;
      send.mockImplementation(async (...args) => {
        writeDraft('ak_writer', undefined, other);
        return sent(...args);
      });
      renderAt('/articles/new');
      fill('Mine', 'My text');
      await confirmPublish();
      expect(await screen.findByRole('heading', { name: 'Your article is live' })).toBeInTheDocument();
      expect(readDraft('ak_writer')).toMatchObject(other);
    });

    it('stays when this tab closes with nothing typed', () => {
      const view = renderAt('/articles/new');
      writeDraft('ak_writer', undefined, other);
      view.unmount();
      expect(readDraft('ak_writer')).toMatchObject(other);
    });
  });

  it('stops before wallet authentication if the API is on a different network', async () => {
    mocks.config.mockResolvedValueOnce({ enabled: true, network: 'other' });
    renderAt('/articles/new');
    fill('Title', 'Text');
    await confirmPublish();
    expect(await screen.findByRole('alert')).toHaveTextContent('different networks');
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
