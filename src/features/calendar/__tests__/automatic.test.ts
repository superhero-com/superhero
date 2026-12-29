import 'fake-indexeddb/auto';
import { Buffer } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import {
  buildTx, encode, Encoding, MemoryAccount, Tag, type Encoded, type Node,
} from '@aeternity/aepp-sdk';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { getSentCall } from '@/libs/sendOnce';
import {
  addPostsFromServer, approveOnce, cancelAutomatic, moveAutomatic, paymentKey, refreshPost,
  rewriteAutomatic,
} from '../automatic';
import { publishOnce } from '../publish';
import type { Quote, ServerPost } from '../schedule-api';
import {
  addItem, deleteItem, editItem, getItem, listItems,
} from '../store';
import { stubLocks } from './locks';

/** Real transactions and signatures. The server and the node are faked, and nothing is sent. */
const AT = Date.UTC(2027, 0, 5, 9);
const SIGNATURE = 'ab'.repeat(64);
const TOKEN = 'c'.repeat(64);

let author: MemoryAccount;
let poster: MemoryAccount;
let quote: Quote;
let id: string;
/** What the server has. `online` is whether its answers arrive, `receives` whether requests do. */
let server: {
  post: ServerPost;
  payment?: string;
  online: boolean;
  receives: boolean;
  refuses?: [number, string];
};
const node = {
  postTransaction: vi.fn(),
  getTransactionInfoByHash: vi.fn(),
};
const api = vi.fn();
const calls = () => api.mock.calls.map(([url]) => String(url).split('/').pop());

type Payment = { recipientId: string; amount: string; payload: string; from: MemoryAccount };
const pay = (change: Partial<Payment> = {}) => {
  const from = change.from ?? author;
  return from.signTransaction(buildTx({
    tag: Tag.SpendTx,
    senderId: from.address,
    recipientId: (change.recipientId ?? quote.recipient) as Encoded.AccountAddress,
    amount: change.amount ?? quote.amount,
    payload: encode(Buffer.from(change.payload ?? quote.payload), Encoding.Bytearray),
    nonce: 4,
    ttl: 100,
    fee: 2e13,
  }), { networkId: 'ae_uat' });
};
const sign = vi.fn();
const approve = () => approveOnce(id, { quote, node: node as unknown as Node, sign });
const refresh = () => refreshPost(id, node as unknown as Node);
const auto = async () => (await getItem(id))?.auto;

beforeEach(async () => {
  // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  stubLocks();
  author = MemoryAccount.generate();
  poster = MemoryAccount.generate();
  const post: ServerPost = {
    id: '11111111-1111-4111-8111-111111111111',
    author: author.address,
    title: 'Hello',
    media: [],
    publishAt: AT,
    state: 'quoted',
    failure: null,
    amount: '19500000000000000',
    paymentHash: null,
    publishHash: null,
  };
  server = { post, online: true, receives: true };
  quote = {
    ...post,
    token: TOKEN,
    digest: '',
    recipient: poster.address,
    payload: `superhero-schedule:${post.id}`,
    expiresAt: Date.now() + 600_000,
  };
  sign.mockReset().mockImplementation(async () => ({ signature: SIGNATURE, payment: await pay() }));
  node.postTransaction.mockReset().mockResolvedValue({ txHash: 'th_any' });
  node.getTransactionInfoByHash.mockReset();
  api.mockReset().mockImplementation(async (url: string, { body }: { body?: string }) => {
    if (!server.receives) throw new TypeError('Failed to fetch');
    const input = body ? JSON.parse(body) : {};
    const action = String(url).split('/').pop();
    if (server.refuses) {
      const [status, code] = server.refuses;
      return Response.json({ code }, { status });
    }
    if (action === 'approve' && server.payment !== input.payment) {
      if (server.payment) return Response.json({ code: 'state' }, { status: 409 });
      server.payment = input.payment;
      server.post = { ...server.post, state: 'awaiting_payment' };
    }
    if (action === 'cancel') server.post = { ...server.post, state: 'cancelled', title: '' };
    if (action === 'time') server.post = { ...server.post, publishAt: Date.parse(input.publishAt) };
    if (action === 'text') server.post = { ...server.post, title: input.title, media: input.media };
    if (!server.online) throw new TypeError('Failed to fetch');
    return Response.json(server.post);
  });
  vi.stubGlobal('fetch', api);
  id = (await addItem(author.address, {
    at: AT, content: { kind: 'post', text: 'Hello', mentions: [] }, channels: { superhero: true, x: false },
  })).id;
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('signing and paying', () => {
  it('gives the server the payment before sending it, and waits for the server to confirm it', async () => {
    node.postTransaction.mockImplementation(async () => {
      expect(server.payment).toBeDefined();
      return { txHash: 'th_any' };
    });
    expect(await approve()).toBe(true);

    expect(node.postTransaction).toHaveBeenCalledOnce();
    expect(node.postTransaction.mock.calls[0][0]).toEqual({ tx: server.payment });
    expect(await auto()).toMatchObject({ state: 'awaiting_payment', amount: quote.amount, token: TOKEN });
    expect(getSentCall(paymentKey(id))).toBeUndefined();

    server.post.state = 'scheduled';
    await refresh();
    expect((await auto())?.state).toBe('scheduled');
  });

  it.each(['the post', 'the payment, after signing the post'])('charges nothing when the user declines %s', async () => {
    sign.mockRejectedValue(new Error('Rejected by user'));
    await expect(approve()).rejects.toThrow('Rejected by user');

    expect(await auto()).toBeUndefined();
    expect(server.payment).toBeUndefined();
    expect(node.postTransaction).not.toHaveBeenCalled();
    expect(getSentCall(paymentKey(id))).toBeUndefined();
    // And the user can start again.
    sign.mockImplementation(async () => ({ signature: SIGNATURE, payment: await pay() }));
    expect(await approve()).toBe(true);
  });

  it.each([
    ['to someone else', () => ({ recipientId: author.address })],
    ['of another amount', () => ({ amount: '1' })],
    ['for another post', () => ({ payload: 'superhero-schedule:other' })],
    ['from another account', () => ({ from: poster })],
  ])('sends no payment %s', async (_name, change) => {
    sign.mockImplementation(async () => ({ signature: SIGNATURE, payment: await pay(change()) }));
    await expect(approve()).rejects.toThrow();
    expect(await auto()).toBeUndefined();
    expect(api).not.toHaveBeenCalled();
    expect(node.postTransaction).not.toHaveBeenCalled();
  });

  it('pays once when two tabs approve the same post', async () => {
    let finish = () => {};
    sign.mockImplementation(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { signature: SIGNATURE, payment: await pay() };
    });
    const first = approve();
    await vi.waitFor(() => expect(sign).toHaveBeenCalled());
    expect(await approve()).toBe(false);
    finish();
    await first;
    // Nor once the first tab let go of it.
    await expect(approve()).rejects.toMatchObject({ code: 'changed' });

    expect(sign).toHaveBeenCalledOnce();
    expect(node.postTransaction).toHaveBeenCalledOnce();
  });

  it('asks for nothing when the post is no longer the one with this fee', async () => {
    await editItem(id, { content: { kind: 'post', text: 'Changed', mentions: [] } });
    await expect(approve()).rejects.toMatchObject({ code: 'changed' });
    expect(sign).not.toHaveBeenCalled();
  });

  it('is not signed at all in a browser that can’t remember the payment', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await expect(approve()).rejects.toMatchObject({ code: 'notSaved' });
    vi.restoreAllMocks();
    expect(await getItem(id)).toMatchObject({ failure: 'approval' });
    expect(node.postTransaction).not.toHaveBeenCalled();
  });
});

describe('when something stops halfway', () => {
  it('sends no payment while the server is down, and goes on with the same one later', async () => {
    server.receives = false;
    await expect(approve()).rejects.toMatchObject({ code: 'offline' });
    expect(node.postTransaction).not.toHaveBeenCalled();
    expect((await auto())?.state).toBe('approving');
    const { tx } = getSentCall<{ tx: string }>(paymentKey(id))!.details;

    server.receives = true;
    await refresh();
    expect(server.payment).toBe(tx);
    expect((await auto())?.state).toBe('awaiting_payment');
    expect(sign).toHaveBeenCalledOnce();
  });

  it('repeats the same payment when the answer of the server was lost', async () => {
    server.online = false;
    await expect(approve()).rejects.toMatchObject({ code: 'offline' });
    const { payment } = server;
    expect(payment).toBeDefined();

    server.online = true;
    await refresh();
    expect(server.payment).toBe(payment);
    expect((await auto())?.state).toBe('awaiting_payment');
  });

  it('believes the server when this browser forgot the payment', async () => {
    server.online = false;
    await expect(approve()).rejects.toThrow();
    localStorage.clear();
    server.online = true;
    await refresh();
    expect((await auto())?.state).toBe('awaiting_payment');
  });

  it('frees the post when neither side has a payment', async () => {
    server.receives = false;
    await expect(approve()).rejects.toThrow();
    localStorage.clear();
    server.receives = true;
    await refresh();
    expect(await getItem(id)).toMatchObject({ failure: 'approval' });
    expect(await auto()).toBeUndefined();
  });

  it('frees the post when the server refuses the payment, which is then never sent', async () => {
    server.refuses = [409, 'expired'];
    await expect(approve()).rejects.toMatchObject({ code: 'expired' });
    expect(await auto()).toBeUndefined();
    expect(getSentCall(paymentKey(id))).toBeUndefined();
    expect(node.postTransaction).not.toHaveBeenCalled();
  });

  it.each([429, 500, 503])('keeps the payment after an answer of %s, which settles nothing', async (status) => {
    server.refuses = [status, 'unavailable'];
    await expect(approve()).rejects.toThrow();
    expect((await auto())?.state).toBe('approving');
    expect(getSentCall(paymentKey(id))).toBeDefined();
  });

  it('leaves the payment to the server when the node does not take it here', async () => {
    node.postTransaction.mockRejectedValue(Object.assign(new Error('no'), { statusCode: 400 }));
    expect(await approve()).toBe(true);
    expect((await auto())?.state).toBe('awaiting_payment');
  });
});

describe('a post that goes out by itself', () => {
  beforeEach(async () => {
    await approve();
    server.post.state = 'scheduled';
    await refresh();
    api.mockClear();
  });

  it('can’t be published, changed or deleted here as well', async () => {
    const send = vi.fn();
    await publishOnce(id, send);
    expect(send).not.toHaveBeenCalled();
    expect(await editItem(id, { at: 5 })).toBeUndefined();
    expect(await deleteItem(id)).toBe(false);
  });

  it('is published once the server and the chain say so', async () => {
    server.post = { ...server.post, state: 'published', publishHash: 'th_published' };
    node.getTransactionInfoByHash.mockResolvedValue({
      callInfo: { returnType: 'ok', returnValue: encode(Buffer.from([14]), Encoding.ContractBytearray), log: [] },
    });
    await refresh();
    expect(await getItem(id)).toMatchObject({ status: 'published', path: '/post/7_v3' });
  });

  it.each(['missed', 'failed', 'payment_failed'] as const)('can be published by hand after it %s', async (state) => {
    server.post = { ...server.post, state };
    await refresh();
    expect(await getItem(id)).toMatchObject({ status: 'scheduled', auto: { state, amount: quote.amount } });
    const send = vi.fn(async () => undefined);
    await publishOnce(id, send);
    expect(send).toHaveBeenCalledOnce();
  });

  it('is only gone here once the server cancelled it', async () => {
    server.receives = false;
    await expect(cancelAutomatic(id)).rejects.toMatchObject({ code: 'offline' });
    expect((await auto())?.state).toBe('scheduled');

    server.receives = true;
    await cancelAutomatic(id);
    expect(await getItem(id)).toBeUndefined();
  });

  it('changes its time and text on the server, without another payment', async () => {
    await moveAutomatic(id, AT + 1000);
    await rewriteAutomatic(id, {
      content: { kind: 'post', text: 'Hello again', mentions: [] }, media: [], signature: SIGNATURE,
    });
    expect(await getItem(id)).toMatchObject({
      at: AT + 1000, content: { text: 'Hello again' }, auto: { state: 'scheduled' },
    });
    expect(calls()).toEqual(['time', 'text']);
    expect(node.postTransaction).toHaveBeenCalledOnce();
  });

  it('needs the wallet to sign in on another device', async () => {
    globalThis.indexedDB = new IDBFactory();
    await addPostsFromServer(author.address, [server.post, { ...server.post, id: 'x', author: poster.address }]);
    await addPostsFromServer(author.address, [server.post]);
    const items = await listItems(author.address);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ at: AT, content: { text: 'Hello' }, auto: { state: 'scheduled' } });
    id = items[0].id;

    await expect(cancelAutomatic(id)).rejects.toMatchObject({ code: 'signIn' });
    await cancelAutomatic(id, 'session');
    expect(await getItem(id)).toBeUndefined();
  });
});
