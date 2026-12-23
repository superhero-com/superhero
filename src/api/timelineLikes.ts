import { API_BASE_URL, CONFIG } from '@/config';
import { OpenAPI } from './generated/core/OpenAPI';
import { request } from './generated/core/request';
import { withSocialGraphTimeout } from './socialGraphPolicy';

export type PostLike = { id: string; count: number; liked: boolean };
type Batch = {
  network: string;
  contract: string;
  wallet: string | null;
  posts: PostLike[];
};

export const timelinePostKey = (id: string, wallet?: string) => [
  'timeline-likes', CONFIG.NETWORK, API_BASE_URL, CONFIG.TIMELINE_LIKES_CONTRACT, id, wallet ?? null,
] as const;

export const validTimelineId = (id: string) => (
  typeof id === 'string' && id.length <= 128 && /^[A-Za-z0-9]+_v[1-9][0-9]*$/.test(id)
);

type Waiting = { id: string; resolve: (value: PostLike) => void; reject: (error: unknown) => void };
const queues = new Map<string, Waiting[]>();

async function readPage(ids: string[], wallet: string | undefined, entries: Waiting[]) {
  try {
    const result = await withSocialGraphTimeout(request<Batch>(OpenAPI, {
      method: 'GET', url: '/api/timeline-likes', query: { ids: ids.join(','), wallet },
    }));
    if (result.network !== CONFIG.NETWORK || result.contract !== CONFIG.TIMELINE_LIKES_CONTRACT
        || result.wallet !== (wallet ?? null) || result.posts.length !== ids.length) {
      throw new Error('Unexpected timeline likes response');
    }
    const byId = new Map(result.posts.map((item) => [item.id, item]));
    ids.forEach((id) => {
      const row = byId.get(id);
      if (!row || !Number.isSafeInteger(row.count) || row.count < 0 || typeof row.liked !== 'boolean'
          || (row.liked && (!wallet || !row.count))) throw new Error('Invalid timeline like');
    });
    entries.forEach(({ id, resolve }) => resolve(byId.get(id)!));
  } catch (error) {
    entries.forEach(({ reject }) => reject(error));
  }
}

// Feed, detail and nested replies keep independent React Query keys. Coalesce
// same-frame reads for one viewer into bounded pages, including repeated cards.
export function readPostLike(id: string, wallet?: string): Promise<PostLike> {
  if (!CONFIG.TIMELINE_LIKES_CONTRACT || !validTimelineId(id)) {
    return Promise.reject(new Error('Unsupported timeline post'));
  }
  return new Promise((resolve, reject) => {
    const key = JSON.stringify(timelinePostKey('', wallet));
    const queue = queues.get(key) ?? [];
    queue.push({ id, resolve, reject });
    if (queue.length > 1) return;
    queues.set(key, queue);
    setTimeout(() => {
      queues.delete(key);
      const grouped = new Map<string, Waiting[]>();
      queue.forEach((entry) => {
        if (!grouped.has(entry.id)) grouped.set(entry.id, []);
        grouped.get(entry.id)!.push(entry);
      });
      const ids = [...grouped.keys()];
      for (let i = 0; i < ids.length; i += 50) {
        const page = ids.slice(i, i + 50);
        readPage(page, wallet, page.flatMap((postId) => grouped.get(postId)!));
      }
    }, 8);
  });
}
