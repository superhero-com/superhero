import BigNumber from 'bignumber.js';
import { SuperheroApi } from '@/api/backend';
import {
  AnalyticsService, PostsAnalyticsService, PostsService, TipsService,
} from '@/api/generated';

export const cacheOptions = { staleTime: 5 * 60_000, retry: 1 };

const day = 86_400_000;
const isoDay = (date: number) => new Date(date).toISOString().slice(0, 10);

// Only completed UTC days. A missing reporting day is different from a reported zero.
export function reportDates(days: number, now = Date.now()) {
  return Array.from({ length: days }, (_, index) => isoDay(now - (days - index) * day));
}

export type Metric = 'posts' | 'replies' | 'launches' | 'transactions';
export type DailyPoint = { date: string } & Partial<Record<Metric, number>>;
type SocialDay = { date: string; total_posts: number; total_comments: number };
type TokenDay = { date: string; total_created_tokens: number; total_transactions: number };
type Topic = { topic_name: string; post_count: number };

function count(value: number) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function dailySeries(
  dates: string[],
  social: SocialDay[],
  tokens: TokenDay[],
): DailyPoint[] {
  const posts = new Map(social.map((row) => [row.date, row]));
  const launches = new Map(tokens.map((row) => [row.date, row]));
  return dates.map((date) => {
    const s = posts.get(date);
    const l = launches.get(date);
    return {
      date,
      // The live posts query groups by day, omitting days with no public posts or replies.
      posts: s ? count(s.total_posts) : 0,
      replies: s ? count(s.total_comments) : 0,
      launches: l && count(l.total_created_tokens),
      transactions: l && count(l.total_transactions),
    };
  });
}

export async function activity(dates: string[]) {
  const range = { startDate: dates[0], endDate: dates[dates.length - 1] };
  const [social, tokens] = await Promise.all([
    PostsAnalyticsService.getPostsAnalyticsData(range),
    AnalyticsService.getAnalyticsData(range),
  ]);
  return dailySeries(dates, social, tokens);
}

export async function topics(dates: string[]): Promise<Topic[]> {
  const rows: Topic[] = await PostsAnalyticsService.getTopTopics({
    startDate: dates[0], endDate: dates[dates.length - 1], limit: 6,
  });
  return rows.filter(({ topic_name: name, post_count: posts }) => name && count(posts));
}

export type Board = 'followers' | 'received' | 'replies' | 'sent' | 'activity';
export type Score = {
  address: string;
  value: BigNumber;
  events: number;
  discussion?: string;
};
export type Ranking = { scores: Score[]; sample?: number; limited?: boolean };

function tally() {
  const scores = new Map<string, Score>();
  return {
    add(address: string, value: BigNumber.Value, discussion?: string) {
      if (!address?.startsWith('ak_')) return;
      const amount = new BigNumber(value);
      if (!amount.isFinite() || !amount.gt(0)) return;
      const score = scores.get(address);
      scores.set(address, {
        address,
        value: amount.plus(score?.value ?? 0),
        events: (score?.events ?? 0) + 1,
        // The API orders discussions by replies, so keep the author's first (busiest) one.
        discussion: score?.discussion ?? discussion,
      });
    },
    ranked() {
      return [...scores.values()].sort((a, b) => (
        b.value.comparedTo(a.value) || a.address.localeCompare(b.address)
      ));
    },
  };
}

type GraphPage = { items: { Follow?: [string, string] }[]; next_cursor: string | null };

async function followers(signal: AbortSignal): Promise<Ranking> {
  // The export cursor pins the graph to a single block. Only Follow(source, target)
  // contributes to reach. Ignore rate limits, blocks and other contract state.
  const sums = tally();
  let cursor: string | null = null;
  for (let page = 0; page < 30; page += 1) {
    const params = new URLSearchParams({ direction: 'export', limit: '100' });
    if (cursor) params.set('cursor', cursor);
    // Each page depends on the cursor from the previous response.
    // eslint-disable-next-line no-await-in-loop
    const snapshot: GraphPage = await SuperheroApi.fetchJson(`/api/social-graph/page?${params}`, { signal });
    snapshot.items.forEach(({ Follow: edge }) => {
      if (edge && edge[0] !== edge[1]) sums.add(edge[1], 1);
    });
    if (snapshot.next_cursor === null) return { scores: sums.ranked() };
    if (!snapshot.next_cursor || cursor === snapshot.next_cursor) break;
    cursor = snapshot.next_cursor;
  }
  // Never publish a partial snapshot as the complete leaderboard.
  throw new Error('Incomplete follow snapshot');
}

type Tip = {
  tx_hash: string;
  sender: { address: string };
  receiver: { address: string };
  amount: string;
};

export async function tipRankings() {
  const received = tally();
  const sent = tally();
  const seen = new Set<string>();
  const response = await TipsService.listTips({ limit: 100, orderBy: 'created_at', orderDirection: 'DESC' }) as {
    items: Tip[]; meta: { totalItems: number };
  };
  response.items.forEach((tip) => {
    if (seen.has(tip.tx_hash)) return;
    seen.add(tip.tx_hash);
    received.add(tip.receiver.address, tip.amount);
    sent.add(tip.sender.address, tip.amount);
  });
  const scope = { sample: seen.size, limited: response.meta.totalItems > seen.size };
  return {
    received: { ...scope, scores: received.ranked() },
    sent: { ...scope, scores: sent.ranked() },
  };
}

type Discussion = { id: string; sender_address: string; total_comments: number };
type Author = { sender_address: string; total_all: number };

export async function loadRanking(board: Exclude<Board, 'received' | 'sent'>, signal: AbortSignal): Promise<Ranking> {
  if (board === 'followers') return followers(signal);
  const sums = tally();
  if (board === 'replies') {
    // total_comments belongs to the author of the parent, unlike top-posters'
    // total_comments which counts replies the account has written.
    const page = await PostsService.listAll({
      limit: 100, orderBy: 'total_comments', orderDirection: 'DESC',
    }) as { items: Discussion[] };
    page.items.forEach((post) => sums.add(post.sender_address, post.total_comments, post.id));
    return { scores: sums.ranked(), sample: page.items.length };
  }
  const dates = reportDates(30);
  const rows: Author[] = await PostsAnalyticsService.getTopPosters({
    startDate: dates[0], endDate: dates[dates.length - 1], limit: 100,
  });
  rows.forEach((row) => sums.add(row.sender_address, row.total_all));
  return { scores: sums.ranked() };
}
