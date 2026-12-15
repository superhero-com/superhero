import type { SocialGraphAction } from '@/utils/socialGraph';

import { isNearbyConfigured } from './config';
import type { VerifiedFriend } from './friends';
import { NEARBY_STORE_PREFIX, nearbyStore } from './store';

const accounts = new Map<string, FriendRevocations>();

export function friendRevocations(network: string, viewer: string): FriendRevocations {
  const key = `${NEARBY_STORE_PREFIX}revoked:${network}:${viewer}`;
  let account = accounts.get(key);
  if (!account) accounts.set(key, (account = new FriendRevocations(key)));
  return account;
}

/** Call before signing; run what it returns once the transaction is confirmed. */
export function nearbySocialAction(
  network: string,
  viewer: string,
  recipient: string,
  action: SocialGraphAction,
) {
  if (!isNearbyConfigured() || action === 'unblock') return undefined;
  // Captured now, so an account switch while signing still records it for the signer.
  const revocations = friendRevocations(network, viewer);
  return () => revocations.confirm(action, recipient);
}

// What another tab stored counts here at once: an unfollow withdraws this tab's area too, and a
// refollow there doesn't stay revoked here, to be written back by this tab's next change.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key, newValue }) => {
    const account = key === null ? undefined : accounts.get(key);
    try {
      account?.adopt(newValue);
    } catch {
      // A malformed row: this tab keeps what it already holds.
    }
  });
}

type Status = 'revoked' | 'recheck';

interface Entry {
  status: Status;
  /** Milliseconds: when it was recorded. */
  at: number;
}

/**
 * How long a revocation waits for the chain to show it. Past that, a read that
 * still shows the follow is no longer lagging: the friend followed again, e.g.
 * from another device, and a chain read decides as for any refollow.
 */
export const REVOKED_FOR_MS = 24 * 3600 * 1000;

function parseEntries(raw: string | null): [string, Entry][] {
  if (raw === null) return [];
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error('Invalid Nearby restrictions');
  return entries.map((entry) => {
    if (
      !Array.isArray(entry)
      || typeof entry[0] !== 'string'
      || (entry[1] !== 'revoked' && entry[1] !== 'recheck')
      || !Number.isSafeInteger(entry[2])
    ) throw new Error('Invalid Nearby restriction');
    return [entry[0], { status: entry[1], at: entry[2] }];
  });
}

const sameEntry = (a: Entry | undefined, b: Entry | undefined) => (
  a?.status === b?.status && a?.at === b?.at
);

export type RevocationCheck = ReturnType<FriendRevocations['check']>;

export class FriendRevocations {
  private readonly entries = new Map<string, Entry>();

  private readonly listeners = new Set<(address: string) => void>();

  private loaded?: Promise<void>;

  private writing = Promise.resolve();

  private retry = false;

  version = 0;

  constructor(private readonly key: string) {}

  subscribe(listener: (address: string) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  has(address: string) {
    return this.entries.has(address);
  }

  private set(address: string, status: Status) {
    this.entries.set(address, { status, at: Date.now() });
  }

  /** What an entry means at `nowMs`: a revocation the chain never showed in time is a recheck. */
  private statusAt(address: string, nowMs: number): Status | undefined {
    const entry = this.entries.get(address);
    if (entry?.status === 'revoked' && nowMs - entry.at >= REVOKED_FOR_MS) return 'recheck';
    return entry?.status;
  }

  private async read() {
    for (const [address, entry] of parseEntries(await nearbyStore.getItem(this.key))) {
      // A block can arrive while storage is being read.
      if (!this.has(address)) this.entries.set(address, entry);
    }
  }

  /** Takes the list another tab stored, which acted last, keeping blocks not stored here yet. */
  adopt(raw: string | null) {
    const next = new Map(parseEntries(raw));
    if (this.retry) {
      for (const [address, entry] of this.entries) {
        if (entry.status === 'revoked' && !next.has(address)) next.set(address, entry);
      }
    }
    const same = next.size === this.entries.size
      && [...next].every(([address, entry]) => sameEntry(this.entries.get(address), entry));
    if (same) return;
    const revoked = [...next].filter(
      ([address, entry]) => entry.status === 'revoked' && this.entries.get(address)?.status !== 'revoked',
    ).map(([address]) => address);
    this.entries.clear();
    next.forEach((entry, address) => this.entries.set(address, entry));
    this.version++;
    revoked.forEach((address) => this.listeners.forEach((listener) => listener(address)));
  }

  async load() {
    this.loaded ??= this.read().catch((error: unknown) => {
      this.loaded = undefined;
      throw error;
    });
    await this.loaded;
    if (this.retry) await this.save();
  }

  private save(apply?: () => void) {
    const write = this.writing.then(async () => {
      apply?.();
      try {
        if (this.entries.size) {
          const rows = [...this.entries].map(([address, { status, at }]) => [address, status, at]);
          await nearbyStore.setItem(this.key, JSON.stringify(rows));
        } else await nearbyStore.removeItem(this.key);
        this.retry = false;
      } catch (error) {
        this.retry = true;
        throw error;
      }
    });
    this.writing = write.catch(() => undefined);
    return write;
  }

  async confirm(action: SocialGraphAction, address: string) {
    if (action === 'unblock') return;
    if (action === 'follow') {
      const before = this.version;
      await this.load();
      if (this.version !== before || !this.has(address)) return;
      this.set(address, 'recheck');
      this.version++;
    } else {
      this.set(address, 'revoked');
      this.version++;
      this.listeners.forEach((listener) => listener(address));
      await this.load().catch((error: unknown) => {
        this.retry = true;
        throw error;
      });
    }
    await this.save();
  }

  // A lagging chain read can still show the relationship from before the transaction.
  check(isCurrent: () => boolean = () => true, nowMs = Date.now()) {
    const { version } = this;
    const assertCurrent = () => {
      if (this.version !== version || !isCurrent()) {
        throw new Error('Obsolete friend lookup');
      }
    };
    const waiting = new Set<string>();
    for (const address of this.entries.keys()) {
      if (this.statusAt(address, nowMs) === 'revoked') waiting.add(address);
    }
    return {
      waiting,
      has: (address: string) => this.has(address),
      reconcile: async (
        removed: readonly string[],
        verified: VerifiedFriend[],
        previous: Readonly<Record<string, VerifiedFriend>>,
      ) => {
        assertCurrent();
        // Keep the old key restricted until the service has queued its withdrawal.
        const restored = verified.filter(
          ({ address }) => !previous[address] && this.statusAt(address, nowMs) === 'recheck',
        );
        if (restored.length || removed.length) {
          await this.save(() => {
            assertCurrent();
            for (const address of removed) this.set(address, 'recheck');
            for (const { address } of restored) this.entries.delete(address);
            this.version++;
          });
        }
        return verified.filter(({ address }) => !this.has(address));
      },
    };
  }
}
