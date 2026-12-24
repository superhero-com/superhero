// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import {
  AccountMemory, AeSdk, buildTx, encode, Encoding, Node, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import { initDAO } from 'bctsl-sdk';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { createFakeTradeNode } from '@/__tests__/helpers/fakeTradeNode';
import { sendVote } from '../createVote';
import { daoErrorKey } from '../daoErrors';
import { checkSentVote, getSentVote, saveSentVote } from '../sentVote';

const DAO = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
const SALE = encode(new Uint8Array(32).fill(4), Encoding.ContractAddress);
const VOTE = encode(new Uint8Array(32).fill(5), Encoding.ContractAddress);
const FEE = 555n * 10n ** 18n;
const CREATED = new ContractByteArrayEncoder().encodeWithType(
  [7n, VOTE],
  new TypeResolver().resolveType({ tuple: ['int', 'contract_pubkey'] }),
);

const stopServers: (() => void)[] = [];
afterEach(() => stopServers.splice(0).forEach((stop) => stop()));

async function setup() {
  const signer = AccountMemory.generate();
  const fake = createFakeTradeNode({ callResult: () => CREATED });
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
  const scope = { networkId: 'ae_uat', account: signer.address as string, saleAddress: SALE as string };
  const post = {
    answer: 'node' as 'node' | 'reset' | 'bad-gateway' | 'to-repeat',
    /** What was saved when the node received each transaction. */
    savedBefore: [] as (string | undefined)[],
  };
  const server = createServer(async (request, response) => {
    let data = '';
    request.setEncoding('utf8').on('data', (chunk) => { data += chunk; });
    await once(request, 'end');
    const url = new URL(request.url!, 'http://127.0.0.1');
    const isPost = request.method === 'POST' && url.pathname === '/v3/transactions';
    if (isPost) post.savedBefore.push(getSentVote(scope)?.hash);
    const ask = () => fake.request(request.method!, url, data ? JSON.parse(data) : null);
    if (isPost && post.answer === 'to-repeat') ask();
    const { status = 200, body } = ask();
    if (isPost && post.answer === 'reset') {
      request.socket.destroy();
      return;
    }
    if (isPost && post.answer === 'bad-gateway') {
      response.writeHead(502, { 'content-type': 'text/html' }).end('<html>Bad Gateway</html>');
      return;
    }
    // The fake account holds 100 AE, less than the fee.
    const answer = url.pathname.startsWith('/v3/accounts/') ? { ...body as object, balance: 9e20 } : body;
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(
      url.pathname.endsWith('/next-nonce') ? body : answer,
    ));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  stopServers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as { port: number };
  const node = new Node(`http://127.0.0.1:${port}`, { retryCount: 3, retryOverallDelay: 30 });
  const sdk = new AeSdk({ accounts: [signer], nodes: [{ name: 'test', instance: node }], ttl: 10000 });
  const dao = await initDAO(sdk, DAO);
  const send = () => sendVote(dao, scope, {
    subject: { AddModerator: [signer.address] } as any, description: 'Why', link: '',
  });
  return {
    entries, fake, node, post, scope, send, signer, storage,
  };
}

const failure = (sending: Promise<void>) => sending.then(() => undefined, daoErrorKey);

describe('sendVote', () => {
  it('saves the signed vote before the node gets it, and the chain then says which one it became', async () => {
    const {
      fake, node, post, scope, send,
    } = await setup();

    await send();

    const sent = getSentVote(scope)!;
    expect(fake.broadcasts).toHaveLength(1);
    expect(sent).toEqual({
      ...scope, contractAddress: DAO, hash: fake.broadcasts[0].hash, nonce: 1, ttl: 30,
    });
    expect(post.savedBefore).toEqual([sent.hash]);
    expect(BigInt(fake.broadcasts[0].call.amount)).toBe(FEE);
    expect(await checkSentVote(sent, node)).toEqual({ state: 'created', vote: { id: 7n, address: VOTE } });
  });

  it.each(['reset', 'bad-gateway'] as const)('sends once and keeps following it when the answer is lost (%s)', async (answer) => {
    const {
      fake, node, post, scope, send,
    } = await setup();
    post.answer = answer;

    await send();

    expect(fake.broadcasts).toHaveLength(1);
    expect(await checkSentVote(getSentVote(scope)!, node)).toMatchObject({ state: 'created' });
  });

  it.each([true, false])('keeps following a vote that the browser posted twice by itself (mined: %s)', async (mined) => {
    const {
      fake, post, scope, send,
    } = await setup();
    fake.settings.autoMine = mined;
    post.answer = 'to-repeat';

    await send();

    expect(getSentVote(scope)?.hash).toBe(fake.broadcasts[0].hash);
  });

  it('takes one refusal by the node as final and forgets the vote', async () => {
    const {
      fake, scope, send, signer,
    } = await setup();
    const sign = signer.signTransaction.bind(signer);
    vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => {
      fake.consumeNonce(signer.address, 1);
      return sign(tx, options);
    });

    expect(await failure(send())).toBe('voting.errors.refused');
    expect(fake.broadcasts).toHaveLength(1);
    expect(getSentVote(scope)).toBeUndefined();
  });

  it('does not send a vote that the browser cannot save', async () => {
    const { fake, send, storage } = await setup();
    storage.full = true;

    expect(await failure(send())).toBe('voting.errors.notSaved');
    expect(fake.broadcasts).toEqual([]);
  });

  it('asks for no signature while another vote is unconfirmed', async () => {
    const { scope, send, signer } = await setup();
    const sign = vi.spyOn(signer, 'signTransaction');
    saveSentVote({
      ...scope, contractAddress: DAO, hash: 'th_other', nonce: 1, ttl: 30,
    });

    await expect(send()).rejects.toThrow('VOTE_ALREADY_SENT');
    expect(sign).not.toHaveBeenCalled();
  });

  it('does not send when another tab sent one while this one was being signed', async () => {
    const {
      fake, scope, send, signer,
    } = await setup();
    const sign = signer.signTransaction.bind(signer);
    vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => {
      saveSentVote({
        ...scope, contractAddress: DAO, hash: 'th_other', nonce: 1, ttl: 30,
      });
      return sign(tx, options);
    });

    await expect(send()).rejects.toThrow('VOTE_ALREADY_SENT');
    expect(fake.broadcasts).toEqual([]);
    expect(getSentVote(scope)?.hash).toBe('th_other');
  });

  it('does not send a vote the wallet signed with another account', async () => {
    const {
      entries, fake, send, signer,
    } = await setup();
    const other = AccountMemory.generate();
    vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => other.signTransaction(
      buildTx({ ...unpackTx(tx, Tag.ContractCallTx), callerId: other.address }),
      options,
    ));

    expect(await failure(send())).toBe('voting.errors.accountChanged');
    expect(fake.broadcasts).toEqual([]);
    expect(entries.size).toBe(0);
  });

  it('passes on a failure from before sending, such as a rejected signature', async () => {
    const { scope, send, signer } = await setup();
    vi.spyOn(signer, 'signTransaction').mockRejectedValue(new Error('Operation rejected by user'));

    expect(await failure(send())).toBe('voting.errors.rejected');
    expect(getSentVote(scope)).toBeUndefined();
  });
});
