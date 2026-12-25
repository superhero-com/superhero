// @vitest-environment node
import {
  beforeEach, describe, expect, it,
} from 'vitest';
import { fillDiskOnNextWrite, installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { createInMemoryKeyValueStore, createIndexedDbKeyValueStore } from '../storage/kv-store';

beforeEach(installIndexedDb);

// The other chat specs use the in-memory store, so it has to behave like the real one.
describe.each([
  ['in-memory', createInMemoryKeyValueStore],
  ['IndexedDB', () => createIndexedDbKeyValueStore()],
])('%s key-value store', (_name, createStore) => {
  it('reads back what was written, and null for anything else', async () => {
    const store = createStore();
    await store.setItem('a', '1');
    await store.setItem('empty', '');

    expect(await store.getItem('a')).toBe('1');
    expect(await store.getItem('empty')).toBe('');
    expect(await store.getItem('missing')).toBeNull();
  });

  it('replaces a value written again, and forgets a removed one', async () => {
    const store = createStore();
    await store.setItem('a', '1');
    await store.setItem('a', '2');
    expect(await store.getItem('a')).toBe('2');

    await store.removeItem('a');
    await store.removeItem('missing');
    expect(await store.getItem('a')).toBeNull();
  });

  it('reads many keys in the order they were asked for', async () => {
    const store = createStore();
    await store.setItem('a', '1');
    await store.setItem('b', '2');

    expect(await store.multiGet(['b', 'missing', 'a'])).toEqual([['b', '2'], ['missing', null], ['a', '1']]);
    expect(await store.multiGet([])).toEqual([]);
  });

  it('removes only the keys it was given, or everything', async () => {
    const store = createStore();
    await Promise.all(['a', 'b', 'c'].map((key) => store.setItem(key, key)));

    await store.multiRemove(['a', 'c', 'missing']);
    expect(await store.getAllKeys()).toEqual(['b']);

    await store.clear();
    expect(await store.getAllKeys()).toEqual([]);
  });
});

describe('IndexedDB key-value store', () => {
  it('keeps values across a reload', async () => {
    await createIndexedDbKeyValueStore().setItem('a', '1');
    expect(await createIndexedDbKeyValueStore().getItem('a')).toBe('1');
  });

  it('rejects a write the browser could not store, and keeps the old value', async () => {
    const store = createIndexedDbKeyValueStore();
    await store.setItem('a', '1');
    fillDiskOnNextWrite();

    await expect(store.setItem('a', '2')).rejects.toThrow('The disk is full.');
    expect(await store.getItem('a')).toBe('1');
  });
});
