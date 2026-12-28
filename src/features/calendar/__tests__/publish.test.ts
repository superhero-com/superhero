import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { Node } from '@aeternity/aepp-sdk';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import { getSentCall, saveSentCall } from '@/libs/sendOnce';
import {
  articleImages, markX, publishOnce, releaseInterrupted, sendKey, settle, withReferences, xText,
} from '../publish';
import {
  addItem, changeItem, getItem,
} from '../store';
import { stubLocks } from './locks';

const observe = vi.hoisted(() => vi.fn());
vi.mock('@/libs/sentTransaction', () => ({ observeTransaction: observe }));

const node = {} as Node;
const post = {
  at: 1,
  content: { kind: 'post' as const, text: 'Hello', mentions: [] },
  channels: { superhero: true, x: true },
};
const sent = (id: string) => ({
  key: sendKey(id),
  details: {},
  networkId: 'ae_uat',
  account: 'ak_one',
  contractAddress: 'ct_any',
  hash: `th_${id}` as const,
  nonce: 1,
  ttl: 30,
});
const status = async (id: string) => (await getItem(id))?.status;

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  stubLocks();
  observe.mockReset();
});

it('sends once when two tabs publish the same item', async () => {
  const { id } = await addItem('ak_one', post);
  let finish = () => {};
  const send = vi.fn(() => new Promise<undefined>((resolve) => {
    finish = () => { saveSentCall(sent(id)); resolve(undefined); };
  }));
  const first = publishOnce(id, send);
  await vi.waitFor(() => expect(send).toHaveBeenCalled());
  await publishOnce(id, send);
  finish();
  await first;
  // And not again once the first tab let go of it.
  await publishOnce(id, send);

  expect(send).toHaveBeenCalledOnce();
  expect(await status(id)).toBe('sending');
});

it('can be published again when the wallet said no', async () => {
  const { id } = await addItem('ak_one', post);
  await expect(publishOnce(id, async () => { throw new Error('Rejected'); })).rejects.toThrow('Rejected');
  expect(await status(id)).toBe('scheduled');
});

it('stays held after an error when a transaction is out', async () => {
  const { id } = await addItem('ak_one', post);
  await publishOnce(id, async () => { saveSentCall(sent(id)); throw new Error('No answer'); });
  expect(await status(id)).toBe('sending');
  await releaseInterrupted(id);
  expect(await status(id)).toBe('sending');
});

it('frees an item whose tab was closed before it sent anything', async () => {
  const { id } = await addItem('ak_one', post);
  await changeItem(id, (item) => ({ ...item, status: 'sending' }));
  await releaseInterrupted(id);
  expect(await getItem(id)).toMatchObject({ status: 'scheduled', failure: 'interrupted' });
});

it('does not free an item that another tab is still publishing', async () => {
  const { id } = await addItem('ak_one', post);
  let finish = () => {};
  const running = publishOnce(id, () => new Promise((resolve) => {
    finish = () => resolve(undefined);
  }));
  await vi.waitFor(async () => expect(await status(id)).toBe('sending'));
  await releaseInterrupted(id);
  expect(await status(id)).toBe('sending');
  finish();
  await running;
});

it('is published only once the chain has it, also after a reload', async () => {
  const { id } = await addItem('ak_one', post);
  await publishOnce(id, async () => { saveSentCall(sent(id)); return undefined; });
  observe.mockResolvedValue({ state: 'confirmed', receipt: {} });
  await settle(id, node, () => '/post/7_v3');
  expect(await getItem(id)).toMatchObject({ status: 'published', path: '/post/7_v3' });
  expect(getSentCall(sendKey(id))).toBeUndefined();
});

it.each(['reverted', 'expired', 'superseded'])('says so when the transaction was %s', async (state) => {
  const { id } = await addItem('ak_one', post);
  await publishOnce(id, async () => { saveSentCall(sent(id)); return undefined; });
  observe.mockResolvedValue({ state });
  await settle(id, node, () => '');
  expect(await getItem(id)).toMatchObject({ status: 'scheduled', failure: state });
});

it('offers X after Superhero, and leaves "posted" to the user', async () => {
  const { id } = await addItem('ak_one', post);
  expect(await markX(id, 'opened')).toBeUndefined();
  await changeItem(id, (item) => ({ ...item, status: 'published' }));
  expect((await markX(id, 'opened'))?.x).toBe('opened');
  expect((await markX(id, 'posted'))?.x).toBe('posted');
  expect(await markX(id, 'opened')).toBeUndefined();
});

it('opens X with the text of a post, or with the title and link of the others', async () => {
  const item = await addItem('ak_one', post);
  expect(xText(item)).toBe('Hello');
  const reel = { ...item, path: '/shorts?short=1', content: { kind: 'reel' as const, shortId: '1', title: 'Reel' } };
  expect(xText(reel, 'https://example.com')).toBe('Reel\nhttps://example.com/shorts?short=1');
});

it('swaps the references of images that were uploaded again', () => {
  const reference = (letter: string) => `ipfs:superhero:images:bafy${letter.repeat(55)}`;
  const text = {
    title: 'Title', cover: reference('a'), body: `![one](${reference('b')}) ![two](${reference('a')})`,
  };
  expect(articleImages(text)).toEqual([reference('a'), reference('b')]);
  const renewed = withReferences(text, new Map([[reference('a'), reference('c')]]));
  expect(renewed.cover).toBe(reference('c'));
  expect(renewed.body).toBe(`![one](${reference('b')}) ![two](${reference('c')})`);
});
