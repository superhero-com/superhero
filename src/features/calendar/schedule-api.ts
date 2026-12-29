import { atom } from 'jotai';
import { API_BASE_URL, CONFIG } from '@/config';
import { postDigest } from '@/features/social/utils/postDigest';

const base = `${(import.meta.env.VITE_PROFILE_MEDIA_API_URL || API_BASE_URL).replace(/\/$/, '')}/api/scheduled-posts`;

export type ServerState = 'quoted' | 'awaiting_payment' | 'scheduled' | 'publishing' | 'published'
  | 'missed' | 'failed' | 'payment_failed' | 'cancelled';

export type SchedulingConfig = {
  enabled: true; paused: boolean; network: string; contract: string; account: string;
  minLeadMs: number; maxAheadMs: number; maxTitleBytes: number;
};

/** A scheduled post as the server has it. It never contains the signature. */
export type ServerPost = {
  id: string; author: string; title: string; media: string[]; publishAt: number;
  state: ServerState; failure: string | null; amount: string;
  paymentHash: string | null; publishHash: string | null;
};

export type Quote = ServerPost & {
  token: string; digest: string; recipient: string; payload: string; expiresAt: number;
};

/** What lets this browser manage a post: the token of its quote, or a signed-in wallet. */
export type ScheduleAccess = { token: string } | { session: string };

/** A wallet that signed in to manage its posts, for half an hour. */
export type ScheduleSession = { token: string; address: string; expiresAt: number };
export const scheduleSessionAtom = atom(undefined as ScheduleSession | undefined);

/** `status` is 0 when no answer came, so nobody knows whether the server did it. */
export class ScheduleError extends Error {
  constructor(readonly code: string, readonly status = 0, options?: ErrorOptions) {
    super(`Scheduling: ${code}`, options);
    this.name = 'ScheduleError';
  }

  /** The server looked at the request and did not do it. */
  get refused() {
    return [400, 404, 409].includes(this.status);
  }
}

async function request<T>(path: string, {
  body, access,
}: { body?: object; access?: ScheduleAccess } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (access) {
    headers.Authorization = 'token' in access ? `Schedule ${access.token}` : `Bearer ${access.session}`;
  }
  let response: Response;
  let data: { code?: unknown } | undefined;
  try {
    response = await fetch(`${base}${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
    data = await response.json();
  } catch (cause) {
    throw new ScheduleError('offline', 0, { cause });
  }
  if (response.ok) return data as T;
  const code = typeof data?.code === 'string' ? data.code : 'unavailable';
  throw new ScheduleError(response.status === 429 ? 'busy' : code, response.status);
}

/** Undefined when posts can't be scheduled ahead here; the one tap flow is always there. */
export async function fetchSchedulingConfig(): Promise<SchedulingConfig | undefined> {
  const config = await request<SchedulingConfig | { enabled: false }>('/config');
  return config.enabled && !config.paused && config.network === CONFIG.NETWORK
    && config.contract === CONFIG.CONTRACT_V3_ADDRESS ? config : undefined;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export async function requestQuote(
  post: { author: string; title: string; media: string[]; publishAt: number },
  config: SchedulingConfig,
): Promise<Quote> {
  const quote = await request<Quote>('/quote', {
    body: { ...post, publishAt: new Date(post.publishAt).toISOString() },
  });
  // The user is about to sign and pay for exactly this.
  if (quote.author !== post.author || quote.title !== post.title
    || quote.publishAt !== post.publishAt || quote.recipient !== config.account
    || quote.digest !== hex(postDigest(post.title, post.media))
    || quote.payload !== `superhero-schedule:${quote.id}` || !/^[1-9]\d*$/.test(quote.amount)) {
    throw new ScheduleError('mismatch');
  }
  return quote;
}

export const approvePost = (
  id: string,
  access: ScheduleAccess,
  body: { signature: string; payment?: string },
) => request<ServerPost>(`/${id}/approve`, { access, body });

export const readPost = (id: string, access: ScheduleAccess) => request<ServerPost>(`/${id}`, { access });

export const listPosts = (access: ScheduleAccess) => request<ServerPost[]>('', { access });

export const cancelPost = (id: string, access: ScheduleAccess) => (
  request<ServerPost>(`/${id}/cancel`, { access, body: {} })
);

export const changePostTime = (id: string, access: ScheduleAccess, publishAt: number) => (
  request<ServerPost>(`/${id}/time`, { access, body: { publishAt: new Date(publishAt).toISOString() } })
);

export const changePostText = (
  id: string,
  access: ScheduleAccess,
  body: { title: string; media: string[]; signature: string },
) => request<ServerPost>(`/${id}/text`, { access, body });

export const requestScheduleChallenge = (address: string) => (
  request<{ id: string; message: string; expiresAt: number }>('/auth/challenge', { body: { address } })
);

export const verifyScheduleChallenge = (id: string, signature: string) => (
  request<ScheduleSession>('/auth/verify', { body: { id, signature } })
);
