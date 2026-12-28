import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import {
  addItem, changeItem, deleteItem, editItem, getImages, getItem, listItems, subscribeCalendar,
} from '../store';
import type { NewCalendarItem } from '../types';

const post = (at: number, text = 'Hello'): NewCalendarItem => ({
  at, content: { kind: 'post', text, mentions: [] }, channels: { superhero: true, x: false },
});
const image = { type: 'image/webp', data: new Uint8Array([1, 2, 3]).buffer };

beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });
afterEach(() => { vi.restoreAllMocks(); });

it('keeps the items of each wallet apart, by time', async () => {
  await addItem('ak_one', post(2, 'later'));
  await addItem('ak_one', post(1, 'sooner'));
  await addItem('ak_two', post(1, 'other wallet'));

  const texts = (await listItems('ak_one')).map(({ content }) => content.kind === 'post' && content.text);
  expect(texts).toEqual(['sooner', 'later']);
  expect(await listItems('ak_two')).toHaveLength(1);
});

it('keeps the files of a post until it is deleted', async () => {
  const { id, imageCount } = await addItem('ak_one', post(1), [image]);
  expect(imageCount).toBe(1);
  expect(new Uint8Array((await getImages(id))[0].data)).toEqual(new Uint8Array([1, 2, 3]));

  expect(await deleteItem(id)).toBe(true);
  expect(await getItem(id)).toBeUndefined();
  expect(await getImages(id)).toEqual([]);
});

it('neither edits nor deletes an item that is being published', async () => {
  const { id } = await addItem('ak_one', post(1));
  await changeItem(id, (item) => ({ ...item, status: 'sending' }));

  expect(await editItem(id, { at: 5 })).toBeUndefined();
  expect(await deleteItem(id)).toBe(false);
  expect((await getItem(id))?.at).toBe(1);
});

it('tells the page about a change', async () => {
  const listener = vi.fn();
  const stop = subscribeCalendar(listener);
  const { id } = await addItem('ak_one', post(1));
  await editItem(id, { at: 2 });
  expect(listener).toHaveBeenCalledTimes(2);
  stop();
});

it('says when the browser blocks storage', async () => {
  vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new DOMException('no', 'SecurityError'); });
  await expect(listItems('ak_one')).rejects.toMatchObject({ code: 'unavailable' });
});

it('says when storage is full, and keeps nothing of the item', async () => {
  await listItems('ak_one');
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  await expect(addItem('ak_one', post(1), [image])).rejects.toMatchObject({ code: 'full' });
  put.mockRestore();
  expect(await listItems('ak_one')).toEqual([]);
});
