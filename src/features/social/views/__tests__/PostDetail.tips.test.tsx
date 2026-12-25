import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { PostsService, TipsService } from '@/api/generated';
import { SuperheroApi } from '@/api/backend';
import PostDetail from '../PostDetail';

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ activeNetwork: { explorerUrl: 'https://explorer.example/' } }),
}));
vi.mock('@/hooks', () => ({ useWallet: () => ({ chainNames: { ak_named: 'fan.chain' } }) }));
vi.mock('../../../../seo/Head', () => ({ Head: () => null }));
vi.mock('../../components/ReplyToFeedItem', () => ({ default: () => <article>The post</article> }));
vi.mock('../../components/CommentForm', () => ({ default: () => null }));
vi.mock('../../components/DirectReplies', () => ({ default: () => null }));

/** A tip as the API sends it. */
const tip = (sender: string, amount: string, id = sender) => ({
  tx_hash: `th_${id}`,
  type: 'TIP_POST:13_v3',
  sender: { address: sender },
  receiver: { address: 'ak_author' },
  amount,
  created_at: '2026-12-20T10:00:00.000Z',
});
let tips: ReturnType<typeof tip>[];
let total: string | undefined;

async function openPost() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/post/13']}>
        <Routes><Route path="/post/:slug" element={<PostDetail standalone={false} />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('The post');
}
const tipList = async () => within((await screen.findByText('Tips')).closest('details')!);

beforeEach(() => {
  tips = [];
  total = undefined;
  window.scrollTo = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.spyOn(PostsService, 'getById').mockResolvedValue({
    id: '13_v3', sender_address: 'ak_author', content: 'The post', media: [], total_comments: 0,
  } as any);
  vi.spyOn(PostsService, 'getComments').mockResolvedValue({ items: [], meta: {} } as any);
  // Other tips exist; the server returns the ones asked for.
  vi.spyOn(TipsService, 'listTips').mockImplementation((async (
    { postId, receiver }: { postId: string; receiver: string },
  ) => ({ items: postId === '13_v3' && receiver === 'ak_author' ? tips : [tip('ak_other', '9')] })) as any);
  vi.spyOn(SuperheroApi, 'getPostTipSummary').mockImplementation(async () => {
    if (total === undefined) throw new Error('Unavailable');
    return { totalTips: total };
  });
});

describe('tips on a post', () => {
  it('lists who tipped how much, with links to them and the transaction', async () => {
    tips = [tip('ak_named', '1234.5'), tip('ak_stranger', '0.25')];
    total = '1234.75';
    await openPost();

    const list = await tipList();
    expect(await list.findByText(/1,234\.75/)).toHaveTextContent('1,234.75 AE');
    expect(list.getByText('2 tips')).toBeInTheDocument();
    expect(list.getByRole('link', { name: 'fan.chain' })).toHaveAttribute('href', '/users/ak_named');
    expect(list.getByRole('link', { name: 'ak_stranger' })).toHaveAttribute('href', '/users/ak_stranger');
    expect(list.getAllByText(/ AE$/, { selector: 'strong' }).map((item) => item.textContent))
      .toEqual(['1,234.5 AE', '0.25 AE']);
    expect(list.getAllByRole('link', { name: 'View' }).map((link) => link.getAttribute('href')))
      .toEqual(['https://explorer.example/transactions/th_ak_named', 'https://explorer.example/transactions/th_ak_stranger']);
  });

  it('says so when only the latest tips are listed', async () => {
    tips = Array.from({ length: 12 }, (_, i) => tip('ak_fan', String(i + 1), `tip${i + 1}`));
    total = '78';
    await openPost();

    const list = await tipList();
    expect(list.getByText('12 tips')).toBeInTheDocument();
    expect(list.getAllByRole('link', { name: 'View' })).toHaveLength(10);
    expect(list.getByText('Showing latest 10 tips.')).toBeInTheDocument();
  });

  it('shows no total rather than a wrong one when it cannot be loaded', async () => {
    tips = [tip('ak_named', '1')];
    await openPost();

    expect((await tipList()).getByText(/—/)).toHaveTextContent('— AE');
  });

  it('shows nothing for a post without tips', async () => {
    await openPost();
    await vi.waitFor(() => expect(TipsService.listTips).toHaveBeenCalled());

    expect(screen.queryByText('Tips')).not.toBeInTheDocument();
  });
});
