// @vitest-environment node
import {
  AccountMemory, AeSdk, Contract, encode, Encoding, Node, Tag, unpackTx, type Encoded,
} from '@aeternity/aepp-sdk';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import { BondingCurveTokenSale } from 'bctsl-sdk';
import { once } from 'node:events';
import { createServer } from 'node:http';
import {
  afterEach, expect, it, vi,
} from 'vitest';
import { createFakeTradeNode, fakeTradeTop } from '@/__tests__/helpers/fakeTradeNode';
import { installTradeLocks } from '@/__tests__/helpers/mockTradeLocks';
import { sellWithMinimumReturn } from '../executeTokenTrade';
import type { SubmittedTokenOrder, TradeConfirmation } from '../submittedTokenOrder';
import {
  getPendingTradeTransaction, getTradeSettlement, reconcileTradeTransaction,
  TradeTransactionPendingError, TradeTransactionRejectedError, withTradeSubmissionLock,
} from '../tradeTransactionRecovery';

vi.mock('../../utils/pendingTrades', () => ({ trackTokenTrade: vi.fn() }));
vi.mock('@/hooks/useOwnedTokens', () => ({ OWNED_TOKENS_QUERY_KEY: ['ownedTokens'] }));

const aci = [{
  contract: {
    name: 'Sale',
    kind: 'contract_main',
    typedefs: [],
    payable: false,
    functions: [
      {
        name: 'sell_return', arguments: [{ name: 'count', type: 'int' }], returns: 'int', payable: false, stateful: false,
      },
      {
        name: 'sell', arguments: [{ name: 'count', type: 'int' }, { name: 'minimum', type: 'int' }], returns: 'int', payable: false, stateful: true,
      },
    ],
  },
}];

type BroadcastAnswer = 'node' | 'none' | 'reset' | 'bad-gateway';
const stopServers: (() => void)[] = [];
afterEach(() => stopServers.splice(0).forEach((stop) => stop()));

async function setup(gasPrice = 1000000000, baseGas = 180000) {
  const signer = AccountMemory.generate();
  const actor = signer.address;
  const address = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
  const value = new ContractByteArrayEncoder().encodeWithType(22500000000000000n, new TypeResolver().resolveType('int'));
  const fake = createFakeTradeNode({
    gasPrice, baseGas, nonce: 2, callResult: () => value,
  });
  fake.settings.pinnedNonce = 3;
  fake.settings.nextNonce = 5;
  const broadcast = {
    answer: 'node' as BroadcastAnswer,
    headers: [] as string[][],
    /** Raw transactions whose post the node takes but never answers. */
    held: new Set<string>(),
    heldPosts: 0,
  };
  const transport = createServer(async (request, response) => {
    try {
      let data = '';
      request.setEncoding('utf8').on('data', (chunk) => { data += chunk; });
      await once(request, 'end');
      const url = new URL(request.url!, 'http://127.0.0.1');
      const body = data ? JSON.parse(data) : null;
      if (broadcast.held.has(body?.tx)) {
        broadcast.heldPosts += 1;
        return;
      }
      const result = fake.request(request.method!, url, body);
      if (request.method === 'POST' && url.pathname === '/v3/transactions') {
        broadcast.headers.push(Object.keys(request.headers));
        if (broadcast.answer === 'none') return;
        if (broadcast.answer === 'reset') {
          request.socket.destroy();
          return;
        }
        if (broadcast.answer === 'bad-gateway') {
          response.writeHead(502, { 'content-type': 'text/html' });
          response.end('<html>Bad Gateway</html>');
          return;
        }
      }
      response.writeHead(result.status ?? 200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(result.body));
    } catch (error) {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ reason: String(error) }));
    }
  });
  const listening = once(transport, 'listening');
  transport.listen(0, '127.0.0.1');
  stopServers.push(() => {
    transport.closeAllConnections();
    transport.close();
  });
  await listening;
  const { port } = transport.address() as { port: number };
  const node = new Node(`http://127.0.0.1:${port}`, { retryCount: 1, retryOverallDelay: 1 });
  const order: SubmittedTokenOrder = {
    networkId: 'ae_uat',
    account: actor,
    saleAddress: address,
    tokenAddress: address,
    tokenName: 'TEST',
    symbol: 'TEST',
    decimals: 18,
    side: 'sell',
    inputSide: 'pay',
    input: '0.000001',
    slippage: 1,
    tokenAmount: 1000000000000n,
    expectedAe: 22500000000000000n,
    quotedAe: 22500000000000000n,
    aeLimit: 22275000000000000n,
    currentPrice: 0n,
    nextPrice: 0n,
  };
  const confirmation: TradeConfirmation = { order, step: 'sell' };
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, item: string) => entries.set(key, item),
    removeItem: (key: string) => entries.delete(key),
  });
  installTradeLocks();
  const contract = new Contract({
    aci,
    onNode: node,
    onAccount: signer,
    address,
    abiVersion: 3,
    gasLimit: 10000,
    amount: 0,
    ttl: 0,
  });
  const sdk = new AeSdk({ accounts: [signer], nodes: [{ name: 'test', instance: node }] });
  const sale = new BondingCurveTokenSale(contract, sdk);
  const onBroadcast = vi.fn();
  const sell = () => withTradeSubmissionLock(order, (submit) => (
    sellWithMinimumReturn(sale, order.tokenAmount, order.aeLimit, {
      confirmation, onSigning: vi.fn(), assertCurrent: vi.fn(), onBroadcast, submit,
    })
  ));
  return {
    sell, contract, node, fake, order, signer, onBroadcast, confirmation, broadcast,
  };
}

it.each([
  { gasPrice: 1000000000, baseGas: 180000 },
  { gasPrice: 2000000000, baseGas: 360000 },
])('signs, validates and broadcasts once under gas schedule $gasPrice/$baseGas', async ({ gasPrice, baseGas }) => {
  const {
    sell, contract, fake, node, order, signer, confirmation, onBroadcast, broadcast,
  } = await setup(gasPrice, baseGas);
  const sign = vi.spyOn(signer, 'signTransaction');
  await expect(contract.$call('sell_return', ['10000'], { callStatic: true })).rejects.toThrow('tx_nonce_already_used_for_account');
  expect(sign).not.toHaveBeenCalled();

  const transaction = await sell();
  expect(transaction).toMatchObject({ step: 'sell', nonce: 5 });
  expect(getPendingTradeTransaction(order)).toEqual(transaction);
  expect(sign).toHaveBeenCalledOnce();
  const [unsigned, options] = sign.mock.calls[0];
  const prepared = unpackTx(unsigned, Tag.ContractCallTx);
  expect(prepared.nonce).toBe(5);
  expect(BigInt(prepared.gasPrice)).toBe(BigInt(gasPrice));
  expect(BigInt(prepared.fee)).toBeGreaterThanOrEqual(BigInt(baseGas) * BigInt(gasPrice));
  expect(BigInt(prepared.fee)).toBeLessThan(BigInt(baseGas + 100000) * BigInt(gasPrice));
  expect(options).toMatchObject({ tradeConfirmation: confirmation });
  expect(fake.dryRuns.slice(0, 3)).toEqual([
    { nonce: 3, top: undefined },
    { nonce: 4, top: fakeTradeTop },
    { nonce: 4, top: fakeTradeTop },
  ]);
  expect(fake.broadcasts.map(({ hash, retry }) => ({ hash, retry }))).toEqual([
    { hash: transaction.hash, retry: null },
  ]);
  // The SDK's retry and queue instructions travel as headers; none may reach the node.
  expect(broadcast.headers[0].filter((name) => name.startsWith('__'))).toEqual([]);
  expect(onBroadcast).toHaveBeenCalledExactlyOnceWith(transaction);
  await expect(reconcileTradeTransaction(order, node)).resolves.toMatchObject({
    state: 'confirmed', receipt: { returnType: 'ok', callerNonce: 5 },
  });
});

it('posts outside the account queue, so another post that never answers does not hold it up', async () => {
  const {
    sell, fake, node, order, broadcast,
  } = await setup();
  const stalled = 'tx_stalled' as Encoded.Transaction;
  broadcast.held.add(stalled);
  // How the SDK posts any other transaction from this account.
  node.postTransaction({ tx: stalled }, {
    requestOptions: { customHeaders: { __queue: `tx-${order.account}` } },
  }).catch(() => {});
  await vi.waitFor(() => expect(broadcast.heldPosts).toBe(1));

  const transaction = await sell();
  expect(fake.broadcasts.map(({ hash }) => hash)).toEqual([transaction.hash]);
  await expect(reconcileTradeTransaction(order, node)).resolves.toMatchObject({
    state: 'confirmed', transaction,
  });
});

it('rejects a signed transaction that fails SDK signature validation before journaling', async () => {
  const {
    sell, fake, order, signer, onBroadcast,
  } = await setup();
  const other = AccountMemory.generate();
  vi.spyOn(signer, 'signTransaction').mockImplementation((tx, options) => other.signTransaction(tx, options));
  await expect(sell()).rejects.toThrow('Signature cannot be verified');
  expect(fake.broadcasts).toHaveLength(0);
  expect(onBroadcast).not.toHaveBeenCalled();
  expect(getPendingTradeTransaction(order)).toBeUndefined();
});

it('settles the journal as rejected when the node refuses the broadcast', async () => {
  const {
    sell, fake, order, onBroadcast,
  } = await setup();
  fake.consumeNonce(order.account, 5);
  fake.settings.pinnedNonce = 5;
  const rejection = sell();
  await expect(rejection).rejects.toBeInstanceOf(TradeTransactionRejectedError);
  await expect(rejection).rejects.toMatchObject({ reason: 'Nonce already used' });
  expect(fake.broadcasts).toHaveLength(1);
  expect(onBroadcast).toHaveBeenCalledOnce();
  expect(getPendingTradeTransaction(order)).toBeUndefined();
  expect(getTradeSettlement(order, fake.broadcasts[0].hash)).toEqual({
    state: 'rejected', reason: 'Nonce already used', settledAt: expect.any(Number),
  });
});

it.each([
  ['goes unanswered', 'none'],
  ['loses its connection', 'reset'],
  ['gets a gateway error', 'bad-gateway'],
] as const)('keeps the journal for settlement when the broadcast %s', async (_, answer) => {
  const {
    sell, fake, node, order, onBroadcast, broadcast,
  } = await setup();
  broadcast.answer = answer;
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(50));

  await expect(sell()).rejects.toBeInstanceOf(TradeTransactionPendingError);
  expect(deadline).toHaveBeenCalledWith(15_000);
  deadline.mockRestore();
  const transaction = getPendingTradeTransaction(order)!;
  expect(transaction).toMatchObject({ hash: fake.broadcasts[0].hash, nonce: 5 });
  expect(fake.broadcasts).toHaveLength(1);
  expect(onBroadcast).toHaveBeenCalledExactlyOnceWith(transaction);

  vi.resetModules();
  const reloaded = await import('../tradeTransactionRecovery');
  await expect(reloaded.reconcileTradeTransaction(order, node)).resolves.toMatchObject({
    state: 'confirmed', transaction, receipt: { callerNonce: 5 },
  });
});
