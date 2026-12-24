// @vitest-environment node
/** NearbyRelay against a scripted relay. */
import type { AddressInfo } from 'node:net';

import { bytesToHex } from '@noble/hashes/utils.js';
import { generateSecretKey, getPublicKey, type NostrEvent } from 'nostr-tools/pure';
import {
  afterEach, beforeAll, beforeEach, describe, expect, it,
} from 'vitest';
import { type WebSocket as Socket, WebSocketServer } from 'ws';

import { NostrIdentityLockedError } from '@/features/chat/identity/revocable-identity';

import { NearbyKind, wrapCard } from '../protocol';
import { identityOf } from '../protocol/__tests__/fixtures';
import {
  type Keys, MAX_FETCH_PAGES, NearbyRelay, WrapRefused,
} from '../relay';

const TIMEOUT_MS = 1000;

const freshKeys = (): Keys => {
  const secret = generateSecretKey();
  return { identity: identityOf(bytesToHex(secret)), pubkey: getPublicKey(secret) };
};

/** What each verb gets back; null leaves the client waiting. */
interface Script {
  event(event: NostrEvent): [boolean, string] | null;
  /**
   * 'serve' answers like a relay, 'silent' not at all; any other string closes
   * the REQ with that reason. A function answers each REQ in turn.
   */
  req: string | (() => string);
  /** The relay's own `max_limit`. */
  maxLimit: number;
  /** When set, each served event comes this long after the last. */
  trickleMs: number;
  /** Serves the newest events whatever `until` asks for. */
  ignoreUntil: boolean;
  /** Serves every match, past the `limit` asked for. */
  ignoreLimit: boolean;
}

interface ReqFilter {
  kinds?: number[];
  '#p'?: string[];
  since?: number;
  until?: number;
  limit?: number;
}

/** What a relay serves for a REQ: matching events, newest first, capped by `limit`. */
function serve(stored: readonly NostrEvent[], filter: ReqFilter, maxLimit: number) {
  const matches = stored.filter(
    (event) => (!filter.kinds || filter.kinds.includes(event.kind))
      && (!filter['#p']
        || event.tags.some((tag) => tag[0] === 'p' && filter['#p']?.includes(tag[1])))
      && (filter.since === undefined || event.created_at >= filter.since)
      && (filter.until === undefined || event.created_at <= filter.until),
  );
  matches.sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
  return matches.slice(0, Math.min(filter.limit ?? maxLimit, maxLimit));
}

async function fakeRelay(stored: NostrEvent[] = []) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => { server.once('listening', resolve); });
  const script: Script = {
    event: () => [true, ''],
    req: 'serve',
    maxLimit: 500,
    trickleMs: 0,
    ignoreUntil: false,
    ignoreLimit: false,
  };
  /** Verbs received per connection, in order. */
  const connections: string[][] = [];
  server.on('connection', (socket: Socket) => {
    const verbs: string[] = [];
    connections.push(verbs);
    const send = (message: unknown[]) => socket.send(JSON.stringify(message));
    send(['AUTH', 'challenge']);
    socket.on('message', (raw) => {
      const [verb, arg, filter] = JSON.parse(String(raw));
      verbs.push(verb);
      if (verb === 'AUTH') send(['OK', arg.id, true, '']);
      if (verb === 'EVENT') {
        const answer = script.event(arg);
        if (answer) send(['OK', arg.id, ...answer]);
      }
      const req = typeof script.req === 'function' ? script.req : () => script.req as string;
      const answer = verb === 'REQ' ? req() : null;
      if (answer === 'serve') {
        const asked: ReqFilter = {
          ...filter,
          ...(script.ignoreUntil && { until: undefined }),
          ...(script.ignoreLimit && { limit: undefined }),
        };
        const events = serve(stored, asked, script.ignoreLimit ? Infinity : script.maxLimit);
        const { trickleMs } = script;
        if (!trickleMs) {
          events.forEach((event) => send(['EVENT', arg, event]));
          send(['EOSE', arg]);
          return;
        }
        const next = (i: number) => {
          if (socket.readyState !== socket.OPEN) return;
          send(i < events.length ? ['EVENT', arg, events[i]] : ['EOSE', arg]);
          if (i < events.length) setTimeout(() => next(i + 1), trickleMs);
        };
        setTimeout(() => next(0), trickleMs);
      } else if (answer !== null && answer !== 'silent') {
        send(['CLOSED', arg, answer]);
      }
    });
  });
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    script,
    connections,
    stop: () => {
      server.clients.forEach((client) => client.terminate());
      return new Promise((resolve) => { server.close(resolve); });
    },
  };
}

const me = freshKeys();
let nextId = 0;
/** A wrap for us at `createdAt`; the client leaves signatures to `unwrap`, so none is needed. */
const wrapAt = (createdAt: number, recipient = me.pubkey): NostrEvent => {
  nextId += 1;
  return {
    id: nextId.toString(16).padStart(64, '0'),
    kind: NearbyKind.GiftWrap,
    pubkey: freshKeys().pubkey,
    created_at: createdAt,
    tags: [['p', recipient]],
    content: '',
    sig: '0'.repeat(128),
  };
};
const idsOf = (events: readonly NostrEvent[]) => events.map((event) => event.id).sort();
const cardFor = (recipient: string): Promise<NostrEvent> => {
  const now = Math.floor(Date.now() / 1000);
  const card = {
    v: 1, seq: now * 1000, valid_until: now + 3600, level: 'off',
  } as const;
  return wrapCard(card, me.identity, recipient, now);
};

describe('NearbyRelay', () => {
  let relay: Awaited<ReturnType<typeof fakeRelay>>;
  let inbox: NearbyRelay;
  let stored: NostrEvent;
  beforeAll(async () => {
    stored = await cardFor(me.pubkey);
  });
  beforeEach(async () => {
    relay = await fakeRelay([stored]);
    inbox = new NearbyRelay(relay.url, me, 500, TIMEOUT_MS);
  });
  afterEach(async () => {
    inbox.close();
    await relay.stop();
  });

  it('never publishes on the connection it logged in on', async () => {
    expect((await inbox.fetch()).map((event) => event.id)).toEqual([stored.id]);
    await inbox.publish(await cardFor(freshKeys().pubkey));
    await inbox.fetch();

    expect(relay.connections).toHaveLength(2);
    const [reads, writes] = relay.connections;
    expect(reads).toContain('AUTH');
    expect(reads).not.toContain('EVENT');
    expect(writes).toEqual(['EVENT']);
  });

  it('sends a round over one connection', async () => {
    // Wrapped up front: the crypto would eat into the connect timeout.
    const round = await Promise.all([1, 2, 3].map(() => cardFor(freshKeys().pubkey)));
    await Promise.all(round.map((wrap) => inbox.publish(wrap)));
    expect(relay.connections).toEqual([['EVENT', 'EVENT', 'EVENT']]);
  });

  it('checks authorization after connecting and sends nothing when denied', async () => {
    const denied = new Error('sharing switched off');
    await expect(
      inbox.publish(stored, () => {
        expect(relay.connections).toEqual([[]]);
        throw denied;
      }),
    ).rejects.toBe(denied);
    await inbox.publish(stored);
    expect(relay.connections).toEqual([['EVENT']]);
  });

  it('runs a final synchronous check after awaiting permission', async () => {
    const denied = new Error('account changed');
    const authorize = async () => () => {
      throw denied;
    };
    await expect(inbox.publish(stored, authorize)).rejects.toBe(denied);
    expect(relay.connections).toEqual([[]]);
  });

  it('fails a read the relay never answers, instead of calling the inbox empty', async () => {
    relay.script.req = 'silent';
    await expect(inbox.fetch()).rejects.toThrow('relay did not answer');

    relay.script.req = 'serve';
    expect(await inbox.fetch()).toHaveLength(1);
    expect(relay.connections).toHaveLength(2);
  });

  it('tells a refusal from silence, and redials only after silence', async () => {
    relay.script.event = () => [false, 'restricted: inbox is full'];
    await expect(inbox.publish(await cardFor(me.pubkey))).rejects.toBeInstanceOf(WrapRefused);
    expect(relay.connections).toHaveLength(1);

    relay.script.event = () => null;
    const silent = inbox.publish(await cardFor(me.pubkey));
    await expect(silent).rejects.toThrow('publish timed out');
    await expect(silent).rejects.not.toBeInstanceOf(WrapRefused);

    relay.script.event = () => [true, ''];
    await inbox.publish(await cardFor(me.pubkey));
    expect(relay.connections).toHaveLength(2);
  });

  it.each([
    ['restricted: inbox is full', true],
    ['invalid: bad signature', true],
    ['blocked: not allowed', true],
    ['pow: difficulty too low', true],
    ['error: Internal error', false],
    ['Internal error: database is locked', false],
    ['rate-limited: slow down', false],
    ['auth-required: log in first', false],
  ])('treats the refusal %j as permanent: %s', async (reason, permanent) => {
    relay.script.event = () => [false, reason];
    const refused = await inbox.publish(await cardFor(me.pubkey)).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(WrapRefused);
    expect((refused as WrapRefused).permanent).toBe(permanent);
  });

  it('takes a wrap the relay already has as sent', async () => {
    relay.script.event = () => [false, 'duplicate: already have this event'];
    await expect(inbox.publish(await cardFor(me.pubkey))).resolves.toBeUndefined();
  });

  it('logs in again once when the relay asks for it', async () => {
    let reqs = 0;
    relay.script.req = () => {
      reqs += 1;
      return reqs === 1 ? 'auth-required: log in first' : 'serve';
    };
    expect(idsOf(await inbox.fetch())).toEqual([stored.id]);
    expect(relay.connections).toHaveLength(2);

    relay.script.req = 'auth-required: log in first';
    await expect(inbox.fetch()).rejects.toThrow('auth-required');
  });

  it('opens new connections after disconnect()', async () => {
    await inbox.fetch();
    await inbox.publish(await cardFor(freshKeys().pubkey));
    inbox.disconnect();
    await inbox.fetch();
    await inbox.publish(await cardFor(freshKeys().pubkey));
    expect(relay.connections).toHaveLength(4);
  });

  it('fails a read at once when it can not sign the AUTH, e.g. once chat locks', async () => {
    const locked: Keys = {
      ...me,
      identity: {
        ...me.identity,
        signEvent: async () => { throw new NostrIdentityLockedError(); },
      },
    };
    inbox.close();
    inbox = new NearbyRelay(relay.url, locked, 500, TIMEOUT_MS);
    await expect(inbox.fetch()).rejects.toBeInstanceOf(NostrIdentityLockedError);
    expect(relay.connections).toEqual([[]]);
  });

  it('closes a connection that opens after close()', async () => {
    const wrap = await cardFor(me.pubkey);
    const publishing = inbox.publish(wrap);
    inbox.close();
    await expect(publishing).rejects.toThrow('closed while connecting');
    expect(relay.connections.flat()).toEqual([]);
  });

  it('never dials again once closed, even for work still running', async () => {
    await inbox.publish(await cardFor(me.pubkey));
    expect(relay.connections).toHaveLength(1);

    inbox.close();
    await expect(inbox.publish(await cardFor(me.pubkey))).rejects.toThrow('inbox closed');
    await expect(inbox.fetch()).rejects.toThrow('inbox closed');
    expect(relay.connections).toHaveLength(1);
  });
});

describe('NearbyRelay reading slowly', () => {
  let relay: Awaited<ReturnType<typeof fakeRelay>>;
  const now = Math.floor(Date.now() / 1000);
  beforeEach(async () => {
    relay = await fakeRelay([1, 2, 3, 4].map((i) => wrapAt(now - i)));
  });
  afterEach(() => relay.stop());

  it('keeps reading a page while events keep coming, past the answer wait in all', async () => {
    relay.script.trickleMs = 300;
    const inbox = new NearbyRelay(relay.url, me, 500, 1000, 5000);
    expect(await inbox.fetch()).toHaveLength(4);
    inbox.close();
  });

  it('fails a page that keeps trickling past its own limit', async () => {
    relay.script.trickleMs = 300;
    const inbox = new NearbyRelay(relay.url, me, 500, 1000, 600);
    await expect(inbox.fetch()).rejects.toThrow('relay did not answer');
    inbox.close();
  });
});

describe('NearbyRelay paging', () => {
  const T = 1_780_000_000;
  const relays: Awaited<ReturnType<typeof fakeRelay>>[] = [];
  afterEach(async () => {
    await Promise.all(relays.splice(0).map((relay) => relay.stop()));
  });

  async function fetchAll(
    stored: NostrEvent[],
    pageSize: number,
    maxLimit = 500,
    since?: number,
    ignoreUntil = false,
  ) {
    const relay = await fakeRelay(stored);
    relays.push(relay);
    relay.script.maxLimit = maxLimit;
    relay.script.ignoreUntil = ignoreUntil;
    const inbox = new NearbyRelay(relay.url, me, pageSize, TIMEOUT_MS);
    try {
      return await inbox.fetch(since);
    } finally {
      inbox.close();
    }
  }

  it('reads every page, only our wraps, from `since` on', async () => {
    const ours = Array.from({ length: 7 }, (_, index) => wrapAt(T - index * 10));
    const theirs = wrapAt(T, freshKeys().pubkey);
    expect(idsOf(await fetchAll([...ours, theirs], 3))).toEqual(idsOf(ours));
    expect(idsOf(await fetchAll(ours, 3, 500, T - 30))).toEqual(idsOf(ours.slice(0, 4)));
  });

  it('reads every page when the relay caps pages below what it asks for', async () => {
    const ours = Array.from({ length: 7 }, (_, index) => wrapAt(T - index * 10));
    expect(idsOf(await fetchAll(ours, 3, 2))).toEqual(idsOf(ours));
  });

  it('rejects the read when the relay ignores `until`', async () => {
    const ours = Array.from({ length: 7 }, (_, index) => wrapAt(T - index * 10));
    await expect(fetchAll(ours, 3, 500, undefined, true)).rejects.toThrow('ignored inbox filter');
  });

  it('rejects a page with more wraps than it asked for, and dials again for the next read', async () => {
    const ours = Array.from({ length: 5 }, (_, index) => wrapAt(T - index * 10));
    const relay = await fakeRelay(ours);
    relays.push(relay);
    relay.script.ignoreLimit = true;
    const inbox = new NearbyRelay(relay.url, me, 3, TIMEOUT_MS);
    try {
      await expect(inbox.fetch()).rejects.toThrow('relay ignored inbox limit');
      relay.script.ignoreLimit = false;
      expect(idsOf(await inbox.fetch())).toEqual(idsOf(ours));
      expect(relay.connections).toHaveLength(2);
    } finally {
      inbox.close();
    }
  });

  it('rejects a relay that only serves one wrap at a time', async () => {
    await expect(fetchAll([wrapAt(T), wrapAt(T - 1)], 3, 1)).rejects.toThrow('ambiguous');
  });

  it('rejects a missing boundary even when the relay returns older wraps', async () => {
    const stored = [wrapAt(T), wrapAt(T - 1), wrapAt(T - 2)];
    const relay = await fakeRelay(stored);
    relays.push(relay);
    let requests = 0;
    relay.script.req = () => {
      if (++requests === 2) stored.splice(1, 1);
      return 'serve';
    };
    const inbox = new NearbyRelay(relay.url, me, 2, TIMEOUT_MS);
    try {
      await expect(inbox.fetch()).rejects.toThrow('missing inbox page boundary');
    } finally {
      inbox.close();
    }
  });

  it('accepts a repeated boundary second smaller than an earlier page', async () => {
    const ours = [wrapAt(T), wrapAt(T - 1), wrapAt(T - 2), wrapAt(T - 2)];
    expect(idsOf(await fetchAll(ours, 5, 3))).toEqual(idsOf(ours));
  });

  it('fails the read of an inbox too large to page through, rather than cut it', async () => {
    const pageSize = 3;
    // Each page after the first repeats the second the last one ended on.
    const fits = Array.from(
      { length: 1 + (MAX_FETCH_PAGES - 2) * (pageSize - 1) },
      (_, index) => wrapAt(T - index * 10),
    );
    expect(idsOf(await fetchAll(fits, pageSize))).toEqual(idsOf(fits));
    const flood = Array.from(
      { length: MAX_FETCH_PAGES * pageSize },
      (_, index) => wrapAt(T - index * 10),
    );
    await expect(fetchAll(flood, pageSize)).rejects.toThrow('inbox too large');
  });

  it.each([2, 3, 500])(
    'rejects an ambiguous second even when the relay caps results at %i',
    async (maxLimit) => {
      const flood = Array.from({ length: 5 }, () => wrapAt(T));
      const older = [wrapAt(T - 10), wrapAt(T - 20)];
      await expect(fetchAll([...flood, ...older], 3, maxLimit)).rejects.toThrow('ambiguous');
    },
  );
});

describe('NearbyRelay connecting', () => {
  /** A socket that never opens, like one to a host that takes the TCP connection and stalls. */
  class StalledSocket {
    static readonly OPEN = 1;

    static instances: StalledSocket[] = [];

    readyState = 0;

    closed = false;

    constructor(readonly url: string) {
      StalledSocket.instances.push(this);
    }

    close() {
      this.closed = true;
    }

    send(): never {
      throw new Error(`${this.url} is not open`);
    }
  }

  it('closes the socket of a connect that timed out', async () => {
    const real = globalThis.WebSocket;
    globalThis.WebSocket = StalledSocket as unknown as typeof WebSocket;
    const inbox = new NearbyRelay('ws://stalled.test', me, 500, 100);
    try {
      await expect(inbox.publish(await cardFor(me.pubkey))).rejects.toMatch('connection timed out');
      await expect(inbox.fetch()).rejects.toMatch('connection timed out');
    } finally {
      inbox.close();
      globalThis.WebSocket = real;
    }
    expect(StalledSocket.instances).toHaveLength(2);
    expect(StalledSocket.instances.every((socket) => socket.closed)).toBe(true);
  });
});
