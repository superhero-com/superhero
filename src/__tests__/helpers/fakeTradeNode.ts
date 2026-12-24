import {
  buildTxHash, encode, Encoding, Tag, unpackTx, type Encoded,
} from '@aeternity/aepp-sdk';

export type FakeTradeCall = ReturnType<typeof unpackTx<Tag.ContractCallTx>>;
type FakeResponse = { status?: number; body: unknown };
type MinedCall = { call: FakeTradeCall; result: Encoded.ContractBytearray; mined: boolean };

export const fakeTradeTop = encode(new Uint8Array(32).fill(3), Encoding.MicroBlockHash);
export function createFakeTradeNode({
  networkId = 'ae_uat',
  gasPrice = 1000000000,
  baseGas = 180000,
  nonce = 0,
  callResult,
}: {
  networkId?: string;
  gasPrice?: number;
  baseGas?: number;
  nonce?: number;
  callResult: (call: FakeTradeCall, mined: boolean) => Encoded.ContractBytearray;
}) {
  const height = 10;
  const transactions = new Map<Encoded.TxHash, MinedCall>();
  const accountNonces = new Map<string, number>();
  const broadcasts: { hash: Encoded.TxHash; call: FakeTradeCall; retry: string | null }[] = [];
  const dryRuns: { nonce: number; top?: string }[] = [];
  const settings = {
    autoMine: true,
    lostAcks: 0,
    pinnedNonce: undefined as number | undefined,
    nextNonce: undefined as number | undefined,
  };
  const receipt = (call: FakeTradeCall, result: Encoded.ContractBytearray) => ({
    caller_id: call.callerId,
    caller_nonce: call.nonce,
    contract_id: call.contractId,
    height,
    gas_price: gasPrice,
    gas_used: 1000,
    log: [],
    return_type: 'ok',
    return_value: result,
  });

  const mine = (hash: Encoded.TxHash) => {
    const record = transactions.get(hash);
    if (!record || record.mined) return;
    record.result = callResult(record.call, true);
    record.mined = true;
    accountNonces.set(record.call.callerId, record.call.nonce);
  };

  function request(method: string, url: URL, data: any): FakeResponse {
    const { pathname, searchParams } = url;
    const account = pathname.match(/^\/v3\/accounts\/([^/]+)(\/.*)?$/);
    if (account) {
      const current = accountNonces.get(account[1]) ?? nonce;
      if (account[2] === '/next-nonce') return { body: { next_nonce: settings.nextNonce ?? current + 1 } };
      return {
        body: {
          id: account[1],
          balance: 1e20,
          kind: 'basic',
          nonce: account[2]?.startsWith('/hash/') ? settings.pinnedNonce ?? current : current,
        },
      };
    }
    if (pathname === '/v3/transactions' && method === 'POST') {
      const raw = data.tx as Encoded.Transaction;
      const hash = buildTxHash(raw);
      const { encodedTx } = unpackTx(raw, Tag.SignedTx);
      if (encodedTx.tag !== Tag.ContractCallTx) throw new Error('Unexpected node submission');
      broadcasts.push({ hash, call: encodedTx, retry: searchParams.get('__sdk-retry') });
      const known = transactions.get(hash);
      if (!known) {
        if (encodedTx.nonce <= (accountNonces.get(encodedTx.callerId) ?? nonce)) {
          return { status: 400, body: { reason: 'Nonce already used' } };
        }
        const result = callResult(encodedTx, false);
        transactions.set(hash, { call: encodedTx, result, mined: false });
        if (settings.autoMine) mine(hash);
      }
      if (settings.lostAcks > 0) {
        settings.lostAcks -= 1;
        return { status: 503, body: { reason: 'Broadcast acknowledgement was lost' } };
      }
      if (known) {
        const code = known.mined ? 'already_accepted' : 'already_known';
        return { status: 400, body: { reason: 'Invalid tx', error_code: code } };
      }
      return { body: { tx_hash: hash } };
    }
    const transaction = pathname.match(/^\/v3\/transactions\/(th_\w+)(\/info)?$/);
    if (transaction) {
      const [, hash, info] = transaction;
      const record = transactions.get(hash as Encoded.TxHash);
      if (!record || (info && !record.mined)) {
        return { status: 404, body: { reason: 'Transaction not found' } };
      }
      if (info) return { body: { call_info: receipt(record.call, record.result) } };
      return {
        body: {
          hash,
          block_height: record.mined ? height : -1,
          block_hash: record.mined ? fakeTradeTop : 'none',
          signatures: [],
          tx: {
            type: 'ContractCallTx',
            caller_id: record.call.callerId,
            nonce: record.call.nonce,
            ttl: record.call.ttl,
            fee: Number(record.call.fee),
          },
        },
      };
    }
    if (pathname === '/v3/dry-run') {
      return {
        body: {
          results: data.txs.map(({ tx }: { tx: Encoded.Transaction }) => {
            const call = unpackTx(tx, Tag.ContractCallTx);
            dryRuns.push({ nonce: call.nonce, top: data.top });
            return settings.pinnedNonce != null && call.nonce <= settings.pinnedNonce
              ? { type: 'contract_call', result: 'error', reason: 'tx_nonce_already_used_for_account' }
              : { type: 'contract_call', result: 'ok', call_obj: receipt(call, callResult(call, false)) };
          }),
        },
      };
    }
    if (pathname.startsWith('/v3/contracts/')) {
      return {
        body: {
          id: pathname.split('/').at(-1), active: true, vm_version: 8, abi_version: 3,
        },
      };
    }
    if (pathname === '/v3/headers/top') return { body: { hash: fakeTradeTop, height } };
    if (pathname === '/v3/key-blocks/current/height') return { body: { height } };
    if (pathname === '/v3/status') {
      return {
        body: {
          network_id: networkId,
          node_version: '7.3.0',
          top_block_height: height,
          syncing: false,
          protocols: [{ version: 6, effective_at_height: 0 }],
        },
      };
    }
    if (pathname === '/v3/protocol-parameters') {
      return {
        body: {
          network_id: networkId,
          current_protocol_version: 6,
          protocols: [{
            version: 6,
            minimum_gas_price: gasPrice,
            gas_per_byte: 20,
            tx_base_gas: [],
            contract_tx_base_gas: [{
              tx_type: 'ContractCallTx', abi_version: 3, tx_base_gas: baseGas,
            }],
            state_gas_per_block: [],
          }],
        },
      };
    }
    if (pathname === '/v3/node-settings') {
      return {
        body: { min_miner_gas_price: gasPrice, block_gas_limit: 6000000, max_auth_fun_gas: 50000 },
      };
    }
    if (pathname === '/v3/recent-gas-prices') {
      return { body: [{ min_gas_price: gasPrice, utilization: 0 }] };
    }
    throw new Error(`Unexpected fake node request: ${method} ${pathname}`);
  }
  return {
    request,
    settings,
    broadcasts,
    dryRuns,
    mine,
    transactions,
    consumeNonce: (account: string, used: number) => { accountNonces.set(account, used); },
  };
}
