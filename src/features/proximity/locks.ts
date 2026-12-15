import type { KeyValueStore } from './service';

/** Web Locks, which every tab of the origin shares; missing in old browsers and some runtimes. */
const webLocks = (): LockManager | undefined => (
  typeof navigator === 'undefined' ? undefined : navigator.locks
);

/** Tells this tab's settings changes from another's, which share the store and its intents. */
export const TAB_ID = Math.random().toString(36).slice(2, 10);

/** Call chains by store, then by key, for runtimes without Web Locks. */
const chains = new WeakMap<KeyValueStore, Map<string, Promise<unknown>>>();

/**
 * Runs `task` once every earlier call for `key` has settled: with Web Locks
 * across the tabs, which share the store, else across this tab's services.
 */
export function chained<T>(store: KeyValueStore, key: string, task: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  // The lock resolves with what the task resolves with; the DOM typing nests the promise.
  // Async, so a task that throws at once still rejects: Node's Web Locks keep
  // the lock held for good when the callback itself throws.
  if (locks) return locks.request(key, async () => task()) as unknown as Promise<T>;
  let byKey = chains.get(store);
  if (!byKey) {
    byKey = new Map();
    chains.set(store, byKey);
  }
  const result = (byKey.get(key) ?? Promise.resolve()).then(task, task);
  byKey.set(key, result.catch(() => undefined));
  return result;
}

/** Settings changes whose call is still running, in this tab or another: that call applies them. */
export interface RunningChanges {
  readonly size: number;
  has(id: string): boolean;
  add(id: string): void;
  delete(id: string): void;
}

/**
 * Each change holds a lock while it runs, so it ends for every tab even when
 * its own tab closes mid-call; a channel tells the other tabs it started, so
 * they can check for it without waiting on a lock query.
 */
type Release = () => void;

class SharedChanges implements RunningChanges {
  private readonly here = new Map<string, Release>();

  private readonly elsewhere = new Set<string>();

  private readonly channel: BroadcastChannel;

  constructor(private readonly prefix: string, private readonly locks: LockManager) {
    this.channel = new BroadcastChannel(`${prefix}started`);
    this.channel.onmessage = ({ data }: MessageEvent) => {
      if (typeof data === 'string') this.watch(data);
    };
    // Changes that started before this tab listened.
    locks.query().then(({ held = [], pending = [] }) => {
      [...held, ...pending].forEach(({ name }) => {
        if (name?.startsWith(prefix)) this.watch(name.slice(prefix.length));
      });
    }, () => undefined);
  }

  get size(): number {
    return this.here.size + this.elsewhere.size;
  }

  has(id: string): boolean {
    return this.here.has(id) || this.elsewhere.has(id);
  }

  add(id: string): void {
    let release: Release = () => {};
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.here.set(id, release);
    // Requested before the others hear of it, so theirs queue behind it.
    this.locks.request(`${this.prefix}${id}`, () => done).catch(() => undefined);
    this.channel.postMessage(id);
  }

  delete(id: string): void {
    this.here.get(id)?.();
    this.here.delete(id);
  }

  private watch(id: string): void {
    if (this.has(id)) return;
    this.elsewhere.add(id);
    const ended = () => this.elsewhere.delete(id);
    this.locks.request(`${this.prefix}${id}`, async () => undefined).then(ended, ended);
  }
}

const running = new WeakMap<KeyValueStore, Map<string, RunningChanges>>();

/** The settings changes running for `key`, one view per tab. */
export function runningChanges(store: KeyValueStore, key: string): RunningChanges {
  let byKey = running.get(store);
  if (!byKey) {
    byKey = new Map();
    running.set(store, byKey);
  }
  let changes = byKey.get(key);
  if (!changes) {
    const locks = webLocks();
    changes = locks && typeof BroadcastChannel !== 'undefined'
      ? new SharedChanges(`${key}:change:`, locks)
      : new Set<string>();
    byKey.set(key, changes);
  }
  return changes;
}
