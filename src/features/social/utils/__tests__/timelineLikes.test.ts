// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import {
  AccountMemory, AeSdk, encode, Encoding, Node,
} from '@aeternity/aepp-sdk';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { quickCost, type QuickIntent } from '@/features/wallet/quick-policy';
import { createFakeTradeNode } from '@/__tests__/helpers/fakeTradeNode';
import {
  clearPendingTransactions, recheckPendingTransactions, trackPendingTransaction,
} from '@/features/pending-transactions/store';
import { likeExecution, pendingLike, sendPostLike } from '../timelineLikes';

const config = vi.hoisted(() => ({
  NODE_URL: '', NETWORK: 'ae_uat', TIMELINE_LIKES_CONTRACT: '',
}));
const read = vi.hoisted(() => vi.fn());
vi.mock('@/config', () => ({ CONFIG: config, API_BASE_URL: 'https://example.org' }));
vi.mock('@/api/timelineLikes', () => ({
  validTimelineId: () => true,
  readPostLike: read,
}));
const address = encode(new Uint8Array(32).fill(7), Encoding.ContractAddress);
const output = new ContractByteArrayEncoder().encodeWithType(true, new TypeResolver().resolveType('bool'));
const cleanup: (() => void)[] = [];
afterEach(() => {
  clearPendingTransactions();
  cleanup.splice(0).forEach((close) => close());
  vi.unstubAllGlobals();
});

async function setup(networkId = 'ae_uat') {
  config.NETWORK = networkId;
  const fake = createFakeTradeNode({ networkId, callResult: () => output });
  fake.settings.autoMine = false;
  const status = { result: 'ok' };
  const memory: Record<string, string> = {};
  vi.stubGlobal('window', {
    localStorage: Object.assign(memory, {
      getItem: (key: string) => memory[key] ?? null,
      setItem: (key: string, value: string) => { memory[key] = value; },
      removeItem: (key: string) => { delete memory[key]; },
    }),
  });
  read.mockResolvedValue({ id: '42_v3', count: 0, liked: false });
  const server = createServer(async (request, response) => {
    let raw = '';
    request.setEncoding('utf8').on('data', (s) => { raw += s; });
    await once(request, 'end');
    const url = new URL(request.url!, 'http://127.0.0.1');
    const result = fake.request(request.method!, url, raw ? JSON.parse(raw) : null);
    const body = result.body as { call_info?: { return_type: string } };
    if (body.call_info) body.call_info.return_type = status.result;
    response.writeHead(result.status ?? 200, { 'content-type': 'application/json' })
      .end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as { port: number };
  config.NODE_URL = `http://127.0.0.1:${port}`;
  config.TIMELINE_LIKES_CONTRACT = address;
  const signer = AccountMemory.generate();
  const sdk = new AeSdk({
    accounts: [signer], nodes: [{ name: 'fake', instance: new Node(config.NODE_URL) }],
  });
  return {
    fake, status, sdk, signer, account: signer.address,
  };
}

describe('timeline wallet execution', () => {
  it.each([true, false])('binds the exact post and reaction to one inline signature (like=%s)', async (like) => {
    const { sdk, signer, account } = await setup('ae_mainnet');
    config.TIMELINE_LIKES_CONTRACT = 'ct_SvvMLP9zU9bCcwjWAG1JnwnzePDbC33fba21hVAQfv5yzy8QF';
    Object.assign(signer, { supportsQuickApproval: true });
    const sign = vi.spyOn(signer, 'signTransaction');
    await sendPostLike(sdk, account, '42_v3', like);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0][1]).toMatchObject({
      quickIntent: { kind: like ? 'like' : 'unlike', postId: '42_v3' },
      networkId: 'ae_mainnet',
    });
    const [tx, options] = sign.mock.calls[0];
    const { quickIntent } = options as unknown as { quickIntent: QuickIntent };
    const total = quickCost(tx, quickIntent, account, config.NETWORK);
    expect(total).toBeGreaterThan(0n);
    expect(total).toBeLessThan(10n ** 18n);
  });

  it('signs once, recovers a lost acknowledgement, and confirms before API indexing', async () => {
    const { fake, sdk, account } = await setup();
    fake.settings.lostAcks = 1;
    await sendPostLike(sdk, account, '42_v3', true);
    const sent = pendingLike('42_v3', account)!;
    expect(sent.step).toBe('sent');
    expect(pendingLike('42_v3', 'another')).toBeNull();
    expect(await likeExecution(sent)).toBe('sent');
    await expect(sendPostLike(sdk, account, '42_v3', true)).rejects.toThrow();
    expect(fake.broadcasts).toHaveLength(1);
    const [{ hash, call }] = fake.broadcasts;
    expect(call.callerId).toBe(account);
    expect(call.contractId).toBe(address);
    expect(BigInt(call.amount)).toBe(0n);
    fake.mine(hash);
    recheckPendingTransactions();
    await vi.waitFor(() => expect(pendingLike('42_v3', account)?.step).toBe('confirmed'));
    read.mockResolvedValue({ id: '42_v3', count: 1, liked: true });
    recheckPendingTransactions();
    await vi.waitFor(() => expect(pendingLike('42_v3', account)).toBeNull());
  });

  it('goes by the newest action when the API skips an older one', async () => {
    const { fake, sdk, account } = await setup();
    const confirm = async (like: boolean) => {
      await sendPostLike(sdk, account, '42_v3', like);
      fake.mine(fake.broadcasts.at(-1)!.hash);
      recheckPendingTransactions();
    };
    await confirm(true);
    await vi.waitFor(() => expect(pendingLike('42_v3', account)?.step).toBe('confirmed'));
    // The API has seen neither yet, which it answers the same as after both.
    await confirm(false);

    await vi.waitFor(() => expect(pendingLike('42_v3', account)).toBeNull());
  });

  it('leaves the likes of other posts and other wallets alone', async () => {
    const { fake, sdk, account } = await setup();
    await sendPostLike(sdk, account, '43_v3', true);
    fake.mine(fake.broadcasts[0].hash);
    trackPendingTransaction({
      kind: 'timeline_like',
      account: 'ak_other',
      txHash: 'th_other',
      meta: { ...pendingLike('43_v3', account)!.meta, postId: '42_v3' },
    });
    await sendPostLike(sdk, account, '42_v3', false);
    fake.mine(fake.broadcasts[1].hash);
    recheckPendingTransactions();

    await vi.waitFor(() => expect(pendingLike('42_v3', account)).toBeNull());
    expect(pendingLike('43_v3', account)).not.toBeNull();
    expect(pendingLike('42_v3', 'ak_other')).not.toBeNull();
  });

  it('goes back to the like when the unlike after it fails', async () => {
    const {
      fake, sdk, account, status,
    } = await setup();
    await sendPostLike(sdk, account, '42_v3', true);
    fake.mine(fake.broadcasts[0].hash);
    recheckPendingTransactions();
    await vi.waitFor(() => expect(pendingLike('42_v3', account)?.step).toBe('confirmed'));

    await sendPostLike(sdk, account, '42_v3', false);
    expect(pendingLike('42_v3', account)?.meta.action).toBe('unlike');
    status.result = 'revert';
    fake.mine(fake.broadcasts[1].hash);
    // Only the unlike: the fake node now gives the same result for every call.
    recheckPendingTransactions({ match: (tx) => tx.meta.action === 'unlike' });

    await vi.waitFor(() => expect(pendingLike('42_v3', account)?.meta.action).toBe('like'));
    expect(pendingLike('42_v3', account)?.step).toBe('confirmed');
  });

  it.each(['error', 'revert'])('treats a mined %s as failed', async (result) => {
    const {
      fake, sdk, account, status,
    } = await setup();
    await sendPostLike(sdk, account, '42_v3', false);
    const sent = pendingLike('42_v3', account)!;
    expect(sent.meta.action).toBe('unlike');
    status.result = result;
    fake.mine(fake.broadcasts[0].hash);
    expect(await likeExecution(sent)).toBe('failed');
  });

  it('does not broadcast with another wallet or network', async () => {
    const { fake, sdk, account } = await setup();
    await expect(sendPostLike(sdk, 'ak_other', '42_v3', true)).rejects.toThrow();
    config.NETWORK = 'ae_mainnet';
    try {
      await expect(sendPostLike(sdk, account, '42_v3', true)).rejects.toThrow('Wrong network');
    } finally {
      config.NETWORK = 'ae_uat';
    }
    expect(fake.broadcasts).toHaveLength(0);
  });
});
