// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import {
  AccountMemory, AeSdk, buildTx, Node, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import {
  AciContractCallEncoder, ContractByteArrayEncoder, TypeResolver,
} from '@aeternity/aepp-calldata';
import TIPPING_V3_ACI from 'tipping-contract/generated/Tipping_v3.aci.json';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { createFakeTradeNode } from '@/__tests__/helpers/fakeTradeNode';
import { CONFIG } from '@/config';
import {
  followSentCall, getSentCall, saveSentCall, type SentCall,
} from '@/libs/sendOnce';
import { AccountChangedError } from '@/utils/pinSigner';
import {
  publishedArticle, sendArticle, sentArticleKey, type SentArticle,
} from '../share-post';

vi.mock('@/config', async (original) => {
  const actual = await original<typeof import('@/config')>();
  return { ...actual, CONFIG: { ...actual.CONFIG, NETWORK: 'ae_uat' } };
});

const encode = (type: string, value: unknown) => new ContractByteArrayEncoder()
  .encodeWithType(value as never, new TypeResolver().resolveType(type));
const reference = `ipfs:superhero:articles:bafy${'b'.repeat(55)}`;
const article: SentArticle = {
  title: ' My title ',
  body: 'The text\r\n\r\nand more',
  cover: null,
  document: { reference, content: 'My title\n\nThe text', media: [reference] },
  language: 'en',
  sentAt: '2026-12-24T10:00:00.000Z',
};
const edit: SentArticle = {
  ...article, edited: { id: '7_v3', authorName: 'Ann', publishedAt: '2026-12-01T10:00:00.000Z' },
};

const stopServers: (() => void)[] = [];
afterEach(() => {
  stopServers.splice(0).forEach((stop) => stop());
  vi.unstubAllGlobals();
});

async function setup() {
  const signer = AccountMemory.generate();
  // Past 2^53, where a number would name another post.
  const fake = createFakeTradeNode({ callResult: () => encode('int', 9007199254740993n) });
  const entries = new Map<string, string>();
  const storage = { full: false };
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, item: string) => {
      if (storage.full) throw new Error('QuotaExceededError');
      entries.set(key, item);
    },
    removeItem: (key: string) => entries.delete(key),
  });
  const saved = (articleId?: string) => (
    getSentCall<SentArticle>(sentArticleKey(signer.address, articleId))
  );
  const post = {
    /** Whether the network fails before or after the node gets each post; then it works. */
    fails: [] as ('before' | 'after')[],
    savedBefore: [] as (string | undefined)[],
  };
  const waits: number[] = [];
  const wait = setTimeout;
  vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => {
    if (ms >= 1000) waits.push(ms);
    return wait(run, ms / 100);
  });
  const server = createServer(async (request, response) => {
    let data = '';
    request.setEncoding('utf8').on('data', (chunk) => { data += chunk; });
    await once(request, 'end');
    const url = new URL(request.url!, 'http://127.0.0.1');
    const isPost = request.method === 'POST' && url.pathname === '/v3/transactions';
    if (isPost) post.savedBefore.push(saved()?.hash);
    const failure = isPost ? post.fails.shift() : undefined;
    if (failure === 'before') {
      request.socket.destroy();
      return;
    }
    const { status = 200, body } = fake
      .request(request.method!, url, data ? JSON.parse(data) : null);
    if (failure === 'after') {
      request.socket.destroy();
      return;
    }
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  stopServers.push(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as { port: number };
  const node = new Node(`http://127.0.0.1:${port}`, { retryCount: 3, retryOverallDelay: 30 });
  const sdk = new AeSdk({ accounts: [signer], nodes: [{ name: 'test', instance: node }], ttl: 10000 });
  const send = (what = article) => sendArticle(sdk, signer.address, what);
  return {
    fake, node, post, saved, send, signer, storage, waits,
  };
}

const anotherTab = (account: string): SentCall<SentArticle> => ({
  key: sentArticleKey(account),
  details: article,
  networkId: 'ae_uat',
  account,
  contractAddress: 'ct_v3',
  hash: 'th_other',
  nonce: 1,
  ttl: 30,
});

describe('sending an article', () => {
  it('saves it before the node gets it, and the chain then says which post it became', async () => {
    const {
      fake, node, post, saved, send, signer,
    } = await setup();

    await send();

    const sent = saved()!;
    expect(fake.broadcasts).toHaveLength(1);
    expect(sent).toMatchObject({
      account: signer.address, hash: fake.broadcasts[0].hash, nonce: 1, ttl: 30, details: article,
    });
    expect(post.savedBefore).toEqual([sent.hash]);
    const outcome = await followSentCall(sent, node);
    if (outcome.state !== 'confirmed') throw new Error(outcome.state);
    expect(publishedArticle(sent, outcome.receipt)).toMatchObject({
      postId: '9007199254740993_v3',
      article: {
        id: '9007199254740993_v3',
        title: 'My title',
        excerpt: 'The text',
        body: 'The text\n\nand more',
        publishedAt: article.sentAt,
        edited: false,
      },
    });
  });

  it('puts exactly the text and media of the pinned document on chain', async () => {
    const { fake, send } = await setup();
    const document = { reference, content: 'Title «ё»\n\n  Text ', media: [reference, 'article-edit:7_v3'] };

    await send({ ...edit, document });

    const [{ call }] = fake.broadcasts;
    expect(call.contractId).toBe(CONFIG.CONTRACT_V3_ADDRESS);
    expect(BigInt(call.amount)).toBe(0n);
    expect(new AciContractCallEncoder(TIPPING_V3_ACI as never)
      .decodeCall('Tipping', 'post_without_tip', call.callData).args)
      .toEqual([document.content, document.media]);
  });

  it('posts the signed transaction again when the network failed before the node got it', async () => {
    const {
      fake, node, post, saved, send, signer, waits,
    } = await setup();
    const sign = vi.spyOn(signer, 'signTransaction');
    post.fails = ['before', 'before'];

    await send();

    expect(sign).toHaveBeenCalledOnce();
    expect(waits).toEqual([1000, 3000]);
    expect(fake.broadcasts).toHaveLength(1);
    expect(await followSentCall(saved()!, node)).toMatchObject({ state: 'confirmed' });
  });

  it.each([true, false])('takes the refusal of a second copy for sent (mined: %s)', async (mined) => {
    const {
      fake, post, saved, send,
    } = await setup();
    fake.settings.autoMine = mined;
    post.fails = ['after'];

    await send();

    expect(fake.broadcasts).toHaveLength(2);
    expect(fake.transactions.size).toBe(1);
    expect(saved()?.hash).toBe(fake.broadcasts[0].hash);
  });

  it('puts one on chain when every answer is lost, and takes no other until it is settled', async () => {
    const {
      fake, node, post, saved, send, signer,
    } = await setup();
    post.fails = ['after', 'after', 'after', 'after'];
    await send();
    const sign = vi.spyOn(signer, 'signTransaction');

    await expect(send()).rejects.toMatchObject({ code: 'alreadySent' });

    expect(sign).not.toHaveBeenCalled();
    expect(fake.broadcasts).toHaveLength(3);
    expect(fake.transactions.size).toBe(1);
    expect(await followSentCall(saved()!, node)).toMatchObject({ state: 'confirmed' });
  });

  it('keeps an edit apart from a new article, under the id of the original', async () => {
    const { node, saved, send } = await setup();
    await send(edit);

    expect(saved()).toBeUndefined();
    const sent = saved('7_v3')!;
    const outcome = await followSentCall(sent, node);
    if (outcome.state !== 'confirmed') throw new Error(outcome.state);
    expect(publishedArticle(sent, outcome.receipt)).toMatchObject({
      postId: '9007199254740993_v3',
      article: {
        id: '7_v3',
        postId: '7_v3',
        authorName: 'Ann',
        publishedAt: '2026-12-01T10:00:00.000Z',
        updatedAt: article.sentAt,
        edited: true,
      },
    });
  });

  it('forgets a post that the node refuses', async () => {
    const {
      fake, saved, send, signer,
    } = await setup();
    const sign = signer.signTransaction.bind(signer);
    vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => {
      fake.consumeNonce(signer.address, 1);
      return sign(tx, options);
    });

    await expect(send()).rejects.toMatchObject({ code: 'refused' });
    expect(fake.broadcasts).toHaveLength(1);
    expect(saved()).toBeUndefined();
  });

  it('sends nothing that the browser cannot save', async () => {
    const { fake, send, storage } = await setup();
    storage.full = true;

    await expect(send()).rejects.toMatchObject({ code: 'notSaved' });
    expect(fake.broadcasts).toEqual([]);
  });

  it('sends nothing when another tab did while this one was signing', async () => {
    const {
      fake, saved, send, signer,
    } = await setup();
    const sign = signer.signTransaction.bind(signer);
    vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => {
      saveSentCall(anotherTab(signer.address));
      return sign(tx, options);
    });

    await expect(send()).rejects.toMatchObject({ code: 'alreadySent' });
    expect(fake.broadcasts).toEqual([]);
    expect(saved()?.hash).toBe('th_other');
  });

  it('passes on why it was not signed, and saves nothing', async () => {
    const { saved, send, signer } = await setup();
    vi.spyOn(signer, 'signTransaction').mockRejectedValue(new AccountChangedError());

    await expect(send()).rejects.toThrow(AccountChangedError);
    expect(saved()).toBeUndefined();
  });

  it('sends nothing that another account signed', async () => {
    const {
      fake, saved, send, signer,
    } = await setup();
    const other = AccountMemory.generate();
    vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => (
      other.signTransaction(buildTx({
        ...unpackTx(tx, Tag.ContractCallTx), callerId: other.address,
      }), options)
    ));

    await expect(send()).rejects.toThrow(AccountChangedError);
    expect(fake.broadcasts).toEqual([]);
    expect(saved()).toBeUndefined();
  });

  it('never makes up a post id from an answer it cannot read', () => {
    const receipt = { returnType: 'ok' as const, returnValue: encode('string', 'no'), log: [] };
    expect(() => publishedArticle(anotherTab('ak_writer'), receipt)).toThrow('Could not verify');
  });
});
