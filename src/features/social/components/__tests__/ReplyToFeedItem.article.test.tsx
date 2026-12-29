import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { PostsService } from '@/api/generated';
import { formatAddress } from '@/utils/address';
import ReplyToFeedItem from '../ReplyToFeedItem';

vi.mock('@/hooks', () => ({ useWallet: () => ({ chainNames: {}, profileDisplayNames: {} }) }));
vi.mock('@/hooks/useCommunityFactory', () => ({ useHashtagAllowedChars: () => undefined }));
const chain = vi.hoisted(() => ({ name: 'writer.chain' }));
vi.mock('@/hooks/useChainName', () => ({
  useStorePostSenderChainNames: () => {},
  useChainName: () => ({ chainName: chain.name }),
}));
vi.mock('@/@components/Address/AddressAvatarWithChainName', () => ({ AddressAvatarWithChainName: () => null }));
vi.mock('@/components/AddressAvatar', () => ({ default: () => null }));
vi.mock('../PostTipButton', () => ({ default: () => null }));
vi.mock('../SharePopover', () => ({ default: () => null }));
vi.mock('../BlockchainInfoPopover', () => ({ BlockchainInfoPopover: () => null }));
vi.mock('../LinkPreviewCard', () => ({ LinkPreviewCard: ({ url }: { url: string }) => <p>{`web preview ${url}`}</p> }));

const post = (content: string, media: string[] = []) => ({
  id: '9_v3',
  slug: '9_v3',
  content,
  sender_address: 'ak_author',
  created_at: '2026-12-07T10:00:00.000Z',
  media,
  tx_args: [],
  total_comments: 0,
});

const article = {
  id: 'free-to-read',
  title: 'Free to read, paid by tips',
  excerpt: 'The article is free to read.',
  body: 'The article is free to read.',
  cover: `ipfs:superhero:images:bafy${'c'.repeat(55)}`,
  author_address: 'ak_2maRHR7dpLyGUe7YLXyVKEc116SJe4zpQCQNTmUvmFpJhd1gs3',
  published_at: '2026-12-07T09:30:00.000Z',
  post_id: '1_v3',
};

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const renderPost = (content: string, media?: string[], fields = {}, homePreview = false) => render(
  <QueryClientProvider client={newClient()}>
    <MemoryRouter>
      <ReplyToFeedItem
        item={{ ...post(content, media), ...fields } as any}
        onOpenPost={() => {}}
        homePreview={homePreview}
      />
    </MemoryRouter>
  </QueryClientProvider>,
);

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  changeLanguage('en');
  chain.name = 'writer.chain';
  vi.spyOn(PostsService, 'getById').mockResolvedValue(null as any);
  vi.spyOn(PostsService, 'getComments')
    .mockResolvedValue({ items: [], meta: { currentPage: 1, totalPages: 1 } } as any);
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/articles/9_v3/summary')) {
      return Response.json({
        ...article,
        id: '9_v3',
        post_id: '9_v3',
        title: 'An edited title',
        author_address: 'ak_author',
        edited: true,
        body: undefined,
      });
    }
    if (url.endsWith('/api/articles/free-to-read')) {
      return new Response(JSON.stringify(article), { status: 200 });
    }
    if (url.includes('/api/articles/')) return new Response('{}', { status: 404 });
    return new Response('[]', { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

describe('posts that link an article', () => {
  it('show the small article card instead of a web page preview', async () => {
    renderPost('New long read, tips welcome https://superhero.com/articles/free-to-read');
    const card = await screen.findByTestId('article-preview-small');
    expect(card).toHaveAttribute('href', '/articles/free-to-read');
    expect(card).toHaveTextContent('Free to read, paid by tips');
    expect(card).toHaveTextContent('1 min read');
    expect(card).toHaveTextContent('writer.chain');
    expect(screen.queryByText(/web preview/)).not.toBeInTheDocument();
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.some((url) => url.endsWith('/api/articles/free-to-read/summary'))).toBe(true);
    expect(urls.some((url) => url.endsWith('/api/articles/free-to-read'))).toBe(true);
  });

  it('show nothing extra when the article is gone, leaving the link in the text', async () => {
    renderPost('Old link https://superhero.com/articles/deleted-one');
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading article' })).not.toBeInTheDocument());
    expect(screen.queryByTestId('article-preview-small')).not.toBeInTheDocument();
    expect(screen.queryByText(/web preview/)).not.toBeInTheDocument();
    expect(screen.getByText(/Old link/)).toBeInTheDocument();
  });

  it('keep the normal preview for other links', async () => {
    renderPost('Look https://news.example/story');
    expect(await screen.findByText('web preview https://news.example/story')).toBeInTheDocument();
    expect(screen.queryByTestId('article-preview-small')).not.toBeInTheDocument();
  });

  it('show the article card for an on-chain article post, read from its media', async () => {
    const reference = `ipfs:superhero:articles:bafy${'a'.repeat(55)}`;
    fetchMock.mockImplementation(async () => Response.json({}, { status: 503 }));
    renderPost('Free to read, paid by tips\n\nThe article is free to read.', [reference]);
    const card = await screen.findByTestId('article-preview-small');
    expect(card).toHaveAttribute('href', '/articles/9_v3');
    expect(card).toHaveTextContent('Free to read, paid by tips');
    expect(screen.queryByText(/web preview/)).not.toBeInTheDocument();
  });

  it.each([
    ['the API cannot check it', async () => Response.json({}, { status: 503 })],
    ['another writer owns the article', async () => Response.json({ ...article, id: '4_v3', title: 'Their title' })],
  ])('do not link an edit to the article it names when %s', async (_case, answer) => {
    const reference = `ipfs:superhero:articles:bafy${'a'.repeat(55)}`;
    fetchMock.mockImplementation(answer);
    const client = newClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ReplyToFeedItem item={post('My title', [reference, 'article-edit:4_v3']) as any} onOpenPost={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(client.getQueryState(['article-summary', '9_v3'])?.status).not.toBe('pending'));
    const card = screen.getByTestId('article-preview-small');
    expect(card).toHaveAttribute('href', '/articles/9_v3');
    expect(card).toHaveTextContent('My title');
    expect(card).not.toHaveTextContent('Edited');
  });

  const newest = {
    id: '4_v3',
    reference: `ipfs:superhero:articles:bafy${'d'.repeat(55)}`,
    title: 'The newest title',
    excerpt: 'The newest lines.',
    cover: null,
    published_at: '2026-12-07T10:00:00.000Z',
    updated_at: '2026-12-09T10:00:00.000Z',
    edited: true,
  };
  const summaryUrls = () => fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/api/articles/'));

  // Post 9 is an earlier edit of article 4.
  const editMedia = [`ipfs:superhero:articles:bafy${'b'.repeat(55)}`, 'article-edit:4_v3'];

  it('shows the article only once in the home feed', () => {
    renderPost('The old title', editMedia, { article: newest }, true);
    expect(screen.getAllByText('The newest title')).toHaveLength(1);
    expect(screen.getByTestId('article-preview-small')).toHaveTextContent('The newest title');
  });

  it('collapses a sensitive article until a reader chooses to reveal it', () => {
    const title = 'Reporting on sexual violence';
    renderPost('The old title', editMedia, { article: { ...newest, title } }, true);
    expect(screen.queryByTestId('article-preview-small')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show post' }));
    expect(screen.getByTestId('article-preview-small')).toHaveTextContent(title);
  });

  it('does not mistake a partial word for a sensitive term', () => {
    renderPost('Grapes', [], {}, true);
    expect(screen.getByText('Grapes')).toBeInTheDocument();
  });

  it('show the version the API sends with the post, without asking for it', () => {
    renderPost('The old title', editMedia, { article: newest });
    const card = screen.getByTestId('article-preview-small');
    expect(card).toHaveAttribute('href', '/articles/4_v3');
    expect(card).toHaveTextContent('The newest title');
    expect(card).toHaveTextContent('Edited Dec 9, 2026');
    expect(screen.queryByText('The old title')).not.toBeInTheDocument();
    expect(summaryUrls()).toEqual([]);
  });

  it('show an edit the API rejected as an ordinary post, without asking again', () => {
    renderPost('My title', editMedia, { article: null });
    expect(screen.getByText('My title')).toBeInTheDocument();
    expect(screen.queryByTestId('article-preview-small')).not.toBeInTheDocument();
    expect(summaryUrls()).toEqual([]);
  });

  it('shorten the address of a writer without a name', () => {
    chain.name = '';
    const address = article.author_address;
    // The API sends the address as the name of such a writer.
    const sender = { address, public_name: address };
    renderPost('The old title', editMedia, { sender_address: address, sender, article: newest });
    const { textContent, ariaLabel } = screen.getByTestId('article-preview-small');
    expect(textContent).toContain(formatAddress(address, 6));
    expect(`${textContent} ${ariaLabel}`).not.toContain(address);
  });

  it.each([
    ['the edit just published here until the API has it', '2026-12-10T10:00:00.000Z', 'My new title'],
    ['the API version once it is newer', '2026-12-08T10:00:00.000Z', 'The newest title'],
  ])('show %s', (_case, updatedAt, title) => {
    const client = newClient();
    client.setQueryData(['article-summary', '4_v3'], {
      id: '4_v3',
      title: 'My new title',
      excerpt: '',
      authorAddress: 'ak_author',
      publishedAt: newest.published_at,
      updatedAt,
      edited: true,
    });
    const item = { ...post('The old title', editMedia), article: newest };
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><ReplyToFeedItem item={item as any} onOpenPost={() => {}} /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('article-preview-small')).toHaveTextContent(title);
  });

  it('show a reply under the newest text of the article it answers', async () => {
    vi.mocked(PostsService.getById).mockResolvedValue({ ...post('The old title', [newest.reference]), id: '4_v3', article: newest } as any);
    renderPost('Nice read', ['comment:4_v3']);
    expect(await screen.findByText(/The newest title/)).toBeInTheDocument();
    expect(screen.queryByText('The old title')).not.toBeInTheDocument();
  });

  it('offers to translate the newest text', async () => {
    const reference = `ipfs:superhero:articles:bafy${'b'.repeat(55)}`;
    renderPost('The old title', [reference], { language: 'de' });
    await waitFor(() => expect(screen.getByRole('link', { name: 'Translate' }))
      .toHaveAttribute('href', expect.stringContaining('text=An+edited+title')));
  });

  it('refreshes both text and card from the summary without downloading the body', async () => {
    const reference = `ipfs:superhero:articles:bafy${'b'.repeat(55)}`;
    renderPost('The old title', [reference]);
    await waitFor(() => expect(screen.getByTestId('article-preview-small')).toHaveTextContent('An edited title'));
    expect(screen.queryByText('The old title')).not.toBeInTheDocument();
    expect(screen.getByTestId('article-preview-small')).toHaveAttribute('href', '/articles/9_v3');
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.some((url) => url.endsWith('/api/articles/9_v3/summary'))).toBe(true);
    expect(urls.some((url) => url.endsWith('/api/articles/9_v3'))).toBe(false);
  });
});
