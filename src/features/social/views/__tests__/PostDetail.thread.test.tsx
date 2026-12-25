import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { PostsService } from '@/api/generated';
import { changeLanguage } from '@/i18n';
import PostDetail from '../PostDetail';

vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => ({ activeNetwork: {} }) }));
vi.mock('@/hooks', () => ({ useWallet: () => ({ chainNames: {} }) }));
vi.mock('../../hooks/usePostTipSummary', () => ({ usePostTipSummary: () => ({}) }));
vi.mock('../../hooks/usePostTips', () => ({ usePostTips: () => ({ data: [] }) }));
vi.mock('../../../../seo/Head', () => ({ Head: () => null }));
vi.mock('../../components/ReplyToFeedItem', () => ({
  default: ({ item, isActive, onOpenPost }: {
    item: { id: string; content: string }; isActive: boolean; onOpenPost: (id: string) => void;
  }) => (
    <article aria-current={isActive}>
      <button type="button" onClick={() => onOpenPost(item.id)}>{item.content}</button>
    </article>
  ),
}));
vi.mock('../../components/CommentForm', () => ({ default: () => null }));
vi.mock('../../components/DirectReplies', () => ({ default: () => null }));

type Post = { id: string; content: string; media: string[]; total_comments: number };
/** The posts the backend has. A reply names its parent in `media`, as the contract stores it. */
let posts: Post[];
const post = (id: string, content: string, parent?: string) => {
  posts.push({
    id: `${id}_v3`, content, media: parent ? [`comment:${parent}_v3`] : [], total_comments: 0,
  });
  const above = posts.find((item) => item.id === `${parent}_v3`);
  if (above) above.total_comments += 1;
};

function openPost(id: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/post/${id}`]}>
        <Routes><Route path="/post/:slug" element={<PostDetail standalone={false} />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const shown = () => screen.getAllByRole('article').map((item) => item.textContent);

beforeEach(async () => {
  await changeLanguage('en');
  window.scrollTo = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  posts = [];
  vi.spyOn(PostsService, 'getById').mockImplementation((async ({ id }: { id: string }) => {
    const found = posts.find((item) => item.id === id);
    if (!found) throw new Error('Not found');
    return found;
  }) as any);
  vi.spyOn(PostsService, 'getComments').mockImplementation((async (
    { id, page = 1, limit = 50 }: { id: string; page?: number; limit?: number },
  ) => {
    const replies = posts.filter((item) => item.media.includes(`comment:${id}`));
    return {
      items: replies.slice((page - 1) * limit, page * limit),
      meta: { currentPage: page, totalPages: Math.ceil(replies.length / limit) },
    };
  }) as any);
  vi.spyOn(PostsService, 'listAll').mockResolvedValue({ items: [] } as any);
});

describe('the conversation around a post', () => {
  it('shows what the post answers above it, oldest first', async () => {
    post('1', 'Question');
    post('2', 'Answer', '1');
    post('3', 'Thanks', '2');
    openPost('3_v3');

    expect(await screen.findByText('Earlier in this conversation')).toBeInTheDocument();
    expect(shown()).toEqual(['Question', 'Answer', 'Thanks']);
    expect(screen.getByText('Thanks').closest('article')).toHaveAttribute('aria-current', 'true');

    fireEvent.click(screen.getByText('Question'));
    await waitFor(() => expect(shown()).toEqual(['Question']));
    expect(screen.queryByText('Earlier in this conversation')).not.toBeInTheDocument();
  });

  it('counts the replies to replies as well', async () => {
    post('1', 'Question');
    Array.from({ length: 51 }, (_, n) => post(`1${n}`, `Reply ${n}`, '1'));
    post('2', 'Reply to a reply', '150');
    openPost('1_v3');

    expect(await screen.findByText('52 replies')).toBeInTheDocument();
  });

  it('shows each post of a circle that name each other once', async () => {
    post('1', 'Chicken', '2');
    post('2', 'Egg', '1');
    openPost('1_v3');

    expect(await screen.findByText('Earlier in this conversation')).toBeInTheDocument();
    expect(shown()).toEqual(['Egg', 'Chicken']);
  });

  it('still shows a post whose parent is gone', async () => {
    post('2', 'Answer', '1');
    openPost('2_v3');

    expect(await screen.findByText('Answer')).toBeInTheDocument();
    await waitFor(() => expect(PostsService.getById).toHaveBeenCalledWith({ id: '1_v3' }));
    // Its failure reaches the page only after a moment.
    await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 20); }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to try again when the post cannot be loaded', async () => {
    openPost('1_v3');
    expect(await screen.findByRole('alert')).toHaveTextContent('Error loading post.');

    post('1', 'Question');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Question')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
