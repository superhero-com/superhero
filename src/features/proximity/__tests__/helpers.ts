import type { NostrEvent } from 'nostr-tools/pure';

import type { Friend } from '../engine';
import type { VerifiedFriend } from '../friends';
import { type NearbyIdentity, openMessage } from '../protocol';
import {
  alice, bob, carol, FRIENDS, NOW,
} from '../protocol/__tests__/fixtures';
import { type Inbox, type Keys, WrapRefused } from '../relay';
import type { KeyValueStore } from '../service';

export const keysOf = (k: { identity: NearbyIdentity; pub: string }): Keys => ({
  identity: k.identity,
  pubkey: k.pub,
});

export interface Person {
  address: string;
  keys: Keys;
}

export const ALICE: Person = { address: FRIENDS[0], keys: keysOf(alice) };
export const BOB: Person = { address: FRIENDS[1], keys: keysOf(bob) };
export const CAROL: Person = { address: FRIENDS[2], keys: keysOf(carol) };

export const friendOf = (who: Person): Friend => ({
  address: who.address,
  pubkey: who.keys.pubkey,
});

/** Confirmed on-chain at the fixtures' NOW unless said otherwise. */
export const verified = (who: Person, verifiedAt = NOW * 1000): VerifiedFriend => ({
  ...friendOf(who),
  name: null,
  verifiedAt,
});

/** Opens a wrap or fails the test. */
export async function open(wrap: NostrEvent, keys: Keys, nowSec: number) {
  const opened = await openMessage(JSON.parse(JSON.stringify(wrap)), keys.identity, nowSec);
  if (opened.ok === false) throw new Error(`could not open: ${opened.reason}`);
  return opened.value;
}

export const recipientOf = (wrap: NostrEvent) => wrap.tags.find((t) => t[0] === 'p')?.[1];

/** A relay that keeps every wrap and serves each only to its `p` recipient, like ours. */
export class MemoryRelay {
  readonly wraps: NostrEvent[] = [];

  failPublish = false;

  /** When set, every publish is refused with this reason. */
  refusal: string | null = null;

  /** Recipients whose inbox is full. */
  readonly full = new Set<string>();

  /** Recipients whose inbox refuses wraps for now, e.g. rate-limited. */
  readonly busy = new Set<string>();

  /** Recipients whose wraps get no answer, e.g. a socket that died on the way. */
  readonly silent = new Set<string>();

  inboxFor(pubkey: string): Inbox {
    return {
      publish: async (wrap, authorize) => {
        // As NearbyRelay does: checked once connected, and again right before sending.
        const check = authorize?.();
        if (check) (await check)();
        if (this.failPublish) throw new Error('relay down');
        if (this.refusal) throw new WrapRefused(this.refusal);
        if (this.full.has(recipientOf(wrap) ?? '')) throw new WrapRefused('restricted: full');
        if (this.busy.has(recipientOf(wrap) ?? '')) throw new WrapRefused('rate-limited: busy');
        if (this.silent.has(recipientOf(wrap) ?? '')) throw new Error('publish timed out');
        this.wraps.push(JSON.parse(JSON.stringify(wrap)));
      },
      fetch: async (since) => this.wraps
        .filter(
          (w) => recipientOf(w) === pubkey && (since === undefined || w.created_at >= since),
        )
        .map((w) => JSON.parse(JSON.stringify(w))),
      disconnect: () => undefined,
      close: () => undefined,
    };
  }
}

interface LockInfo {
  name: string;
  mode: 'exclusive';
}

type Grant = () => void;

/**
 * Web Locks as a browser grants them to its tabs: exclusive, in the order asked
 * for. Node 24 has its own, which every test in the process would share.
 */
export function fakeLocks() {
  /** By name: the holder first, then the requests waiting. */
  const queues = new Map<string, Grant[]>();
  return {
    request<T>(name: string, task: () => T | Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const queue = queues.get(name) ?? [];
        queues.set(name, queue);
        const release = () => {
          queue.shift();
          if (queue.length) queue[0]();
          else queues.delete(name);
        };
        queue.push(() => {
          Promise.resolve().then(task).then(
            (value) => {
              release();
              resolve(value);
            },
            (error: unknown) => {
              release();
              reject(error);
            },
          );
        });
        if (queue.length === 1) queue[0]();
      });
    },

    async query(): Promise<{ held: LockInfo[]; pending: LockInfo[] }> {
      const held: LockInfo[] = [];
      const pending: LockInfo[] = [];
      queues.forEach((queue, name) => {
        queue.forEach((_, index) => (index ? pending : held).push({ name, mode: 'exclusive' }));
      });
      return { held, pending };
    },
  };
}

export type FakeLocks = ReturnType<typeof fakeLocks>;

/**
 * BroadcastChannel between the tabs of one test. Node's own reaches every test
 * in the process; like a browser's, these deliver as a task, to the others only.
 */
export function fakeChannels() {
  const byName = new Map<string, Set<FakeChannel>>();
  class FakeChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null;

    constructor(readonly name: string) {
      const channels = byName.get(name) ?? new Set();
      byName.set(name, channels.add(this));
    }

    postMessage(data: unknown) {
      byName.get(this.name)?.forEach((channel) => {
        if (channel !== this) setTimeout(() => channel.onmessage?.({ data }), 0);
      });
    }

    close() {
      byName.get(this.name)?.delete(this);
    }
  }
  return FakeChannel;
}

export function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
}
