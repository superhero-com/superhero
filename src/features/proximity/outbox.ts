import type { NostrEvent } from 'nostr-tools/pure';

import { type CardPayload, isLevel, type Sealed } from './protocol';
import type { KeyValueStore } from './service';

export interface Queued extends Sealed {
  wrap: NostrEvent;
  card?: Pick<CardPayload, 'level' | 'valid_until'> & { seq?: number };
}

const groups = ['settings', 'withdrawals', 'areas'] as const;
type Group = (typeof groups)[number];
const groupOf = (entry: Queued): Group => (!entry.card ? 'settings' : entry.card.level === 'off' ? 'withdrawals' : 'areas');

// Encrypted entries are ASCII. Capped rows keep each store write bounded however long the queue.
const ROW_LIMIT = 256 * 1024;

function pages(entries: Queued[]) {
  const parts: string[] = [];
  let page = '[';
  for (const entry of entries) {
    const encoded = JSON.stringify(entry);
    if (encoded.length + 2 > ROW_LIMIT) throw new Error('Nearby outbox entry too large');
    if (page.length + encoded.length + 2 > ROW_LIMIT) {
      parts.push(`${page}]`);
      page = '[';
    }
    page += (page.length > 1 ? ',' : '') + encoded;
  }
  parts.push(`${page}]`);
  return parts;
}

interface Index {
  slot: number;
  count: number;
}

class CorruptBatch extends Error {}

export class Outbox {
  private readonly indexes = new Map<Group, Index>();

  private readonly unavailable = new Map<Group, unknown>();

  private readonly loaded = new Map<Group, Queued[]>();

  constructor(
    private readonly store: KeyValueStore,
    private readonly key: string,
    private readonly me: string,
    private readonly assertOpen: () => void,
  ) {}

  get error(): 'corrupt' | 'unavailable' | undefined {
    if (!this.unavailable.size) return;
    for (const error of this.unavailable.values()) {
      if (error instanceof CorruptBatch || error instanceof SyntaxError) return 'corrupt';
    }
    return 'unavailable';
  }

  private row(group: Group) {
    return group === 'areas' ? this.key : `${this.key}:${group}`;
  }

  private valid(entry: Queued): boolean {
    return (
      typeof entry?.recipient === 'string'
      && typeof entry.seal?.id === 'string'
      && Array.isArray(entry.wrap?.tags)
      && entry.wrap.tags.find((tag) => tag[0] === 'p')?.[1] === entry.recipient
      && (entry.card
        ? isLevel(entry.card.level) && Number.isSafeInteger(entry.card.valid_until)
        : entry.recipient === this.me)
    );
  }

  private async read(group: Group): Promise<Queued[]> {
    const key = this.row(group);
    const raw = await this.store.getItem(key);
    if (raw === null) return [];
    const head = JSON.parse(raw);
    if (Array.isArray(head)) return head;
    if (![0, 1].includes(head?.slot) || !Number.isSafeInteger(head.count) || head.count < 1) throw new CorruptBatch('Invalid Nearby outbox index');
    const result: Queued[] = [];
    for (let i = 0; i < head.count; i++) {
      const part = await this.store.getItem(`${key}:${head.slot}:${i}`);
      if (!part) throw new CorruptBatch('Missing Nearby outbox page');
      const entries = JSON.parse(part);
      if (!Array.isArray(entries)) throw new CorruptBatch('Invalid Nearby outbox page');
      result.push(...entries);
    }
    this.indexes.set(group, head);
    return result;
  }

  async load(): Promise<Queued[]> {
    this.indexes.clear();
    this.unavailable.clear();
    this.loaded.clear();
    const queue = new Map<string, Queued>();
    for (const group of groups) {
      try {
        const entries = await this.read(group);
        if (!entries.every((entry) => this.valid(entry))) throw new CorruptBatch('Invalid Nearby outbox');
        this.loaded.set(group, entries);
        // During migration the original row can still contain the old copies.
        for (const entry of entries) {
          if (!queue.has(entry.recipient)) queue.set(entry.recipient, entry);
        }
      } catch (error) {
        this.unavailable.set(group, error);
      }
    }
    return [...queue.values()];
  }

  async save(queue: Queued[]) {
    for (const group of groups) {
      const entries = queue.filter((entry) => groupOf(entry) === group);
      if (this.unavailable.has(group)) {
        if (entries.length) throw this.unavailable.get(group);
        continue;
      }
      const old = this.loaded.get(group);
      if (old && old.length === entries.length && entries.every((entry, i) => entry === old[i])) {
        continue;
      }
      const key = this.row(group);
      const previous = this.indexes.get(group);
      const parts = pages(entries);
      const slot = previous?.slot === 0 ? 1 : 0;
      const index = { slot, count: parts.length };
      if (parts.length > 1) {
        for (const [i, page] of parts.entries()) {
          this.assertOpen();
          await this.store.setItem(`${key}:${slot}:${i}`, page);
        }
      }
      // Commit the index last. A terminated migration can read the original row again.
      this.assertOpen();
      await this.store.setItem(key, parts.length === 1 ? parts[0] : JSON.stringify(index));
      this.loaded.set(group, entries);
      if (parts.length === 1) this.indexes.delete(group);
      else this.indexes.set(group, index);
      if (previous) {
        for (let i = 0; i < previous.count; i++) {
          this.assertOpen();
          await this.store.removeItem(`${key}:${previous.slot}:${i}`);
        }
      }
    }
  }
}
