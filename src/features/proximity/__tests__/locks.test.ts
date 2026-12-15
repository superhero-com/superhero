// @vitest-environment node
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';

import { chained, runningChanges } from '../locks';
import { fakeChannels, fakeLocks, memoryStore } from './helpers';

const settle = () => new Promise((resolve) => {
  setTimeout(resolve, 0);
});

/** A task that waits for `until`, noting when it started and ended. */
function step(order: string[], name: string, until: Promise<void>) {
  return async () => {
    order.push(`${name} start`);
    await until;
    order.push(`${name} end`);
  };
}

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

describe('nearby locks', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['with Web Locks', fakeLocks],
    ['without them', () => undefined],
  ])('runs calls for a key one at a time, %s', async (_, makeLocks) => {
    vi.stubGlobal('navigator', { locks: makeLocks() });
    const store = memoryStore();
    const order: string[] = [];
    const first = gate();
    const failing = chained(store, 'k', async () => {
      await step(order, 'a', first.opened)();
      throw new Error('a failed');
    });
    const second = chained(store, 'k', step(order, 'b', Promise.resolve()));
    const other = chained(store, 'other', step(order, 'c', Promise.resolve()));
    await other;
    expect(order).toEqual(['a start', 'c start', 'c end']);
    first.open();
    await expect(failing).rejects.toThrow('a failed');
    await second;
    expect(order.slice(3)).toEqual(['a end', 'b start', 'b end']);
  });

  // Node has Web Locks from version 24, and a callback that throws there keeps its lock.
  it.runIf(typeof navigator !== 'undefined' && navigator.locks)(
    "frees the key when a task throws at once, with the runtime's Web Locks",
    async () => {
      const store = memoryStore();
      const key = 'nearby:test:throws-at-once';
      const closed = () => {
        throw new Error('closed');
      };
      await expect(chained(store, key, closed)).rejects.toThrow('closed');
      const { held = [], pending = [] } = await navigator.locks.query();
      expect([...held, ...pending].filter(({ name }) => name === key)).toEqual([]);
    },
  );

  it("sees another tab's change from the time it starts until it ends", async () => {
    const locks = fakeLocks();
    vi.stubGlobal('navigator', { locks });
    vi.stubGlobal('BroadcastChannel', fakeChannels());
    const tabA = runningChanges(memoryStore(), 'nearby:a');
    const tabB = runningChanges(memoryStore(), 'nearby:a');
    const elsewhere = runningChanges(memoryStore(), 'nearby:b');

    tabA.add('1');
    expect(tabA.has('1')).toBe(true);
    await settle();
    expect(tabB.has('1')).toBe(true);
    expect(tabB.size).toBe(1);
    expect(elsewhere.size).toBe(0);

    tabA.delete('1');
    await settle();
    expect([tabA.size, tabB.size]).toEqual([0, 0]);
    const { held, pending } = await locks.query();
    expect([...held, ...pending]).toEqual([]);
  });

  it('finds the changes that started before the tab opened', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    vi.stubGlobal('BroadcastChannel', fakeChannels());
    const tabA = runningChanges(memoryStore(), 'nearby:a');
    tabA.add('1');
    const later = runningChanges(memoryStore(), 'nearby:a');
    await settle();
    expect(later.has('1')).toBe(true);
    tabA.delete('1');
    await settle();
    expect(later.size).toBe(0);
  });

  it('keeps changes to the tab without Web Locks', () => {
    vi.stubGlobal('navigator', {});
    const store = memoryStore();
    const changes = runningChanges(store, 'nearby:a');
    changes.add('1');
    expect(runningChanges(store, 'nearby:a').has('1')).toBe(true);
    expect(runningChanges(memoryStore(), 'nearby:a').size).toBe(0);
  });
});
