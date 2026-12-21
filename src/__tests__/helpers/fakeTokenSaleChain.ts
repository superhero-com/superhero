import {
  buildTx, buildTxHash, Contract, encode, Encoding, Tag, unpackTx,
  type ContractMethodsBase, type Encoded,
} from '@aeternity/aepp-sdk';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import { CONFIG } from '@/config';
import type { TradeConfirmation } from '@/features/trending/libs/submittedTokenOrder';
import { buyPrice, curvePrice, sellReturn } from './bondingCurveContract';

type FakeAeSdk = {
  address: string;
  _resolveAccount: () => {
    address: string;
    signTransaction: (
      tx: Encoded.Transaction,
      options?: { tradeConfirmation?: TradeConfirmation },
    ) => Promise<Encoded.Transaction>;
  };
  api: any;
  getContext: (options: any) => any;
  getBalance: (address: string) => Promise<string>;
  _accounts: { current: Record<string, object> };
};
type TradeContract = Contract<ContractMethodsBase>;
type FakeSale = {
  address: string;
  aeSdk: FakeAeSdk;
  contract: TradeContract;
  tokenContractInstance: () => Promise<TradeContract>;
};
type TransactionFault = 'broadcast' | 'polling' | 'receipt' | 'events';
type FakeEvent = { name: string; args: unknown[]; contract: { address: string } };
type Settle = () => FakeEvent[];
type FakeReceipt = {
  callerId: string;
  callerNonce: number;
  contractId: string;
  height: number;
  returnType: string;
  log: FakeEvent[];
  returnValue: string;
};

/**
 * One account trading one token sale on an in-memory chain, behind the parts of
 * contract and AeSdk interfaces the app calls. Trades settle through an independent
 * contract pricing model using the attachment/minimum actually requested by the app.
 * Read-only preflight does not sign or change balances. Stateful calls sign and
 * execute after it, so `othersTrade` inside `holdNextSignature` moves the market the way
 * another block would.
 */
export interface FakeTokenSaleChain {
  account: string;
  token: string;
  /** Token supply, the account's AE and token balances, in aettos. */
  supply: bigint;
  ae: bigint;
  tokens: bigint;
  /** What the sale may still spend of the account's tokens, if an allowance exists. */
  readonly allowance: bigint | undefined;
  /** Entrypoints the wallet was asked to sign, in order. */
  signed: string[];
  rejectSignatures: (message: string) => void;
  failTransactionAt: (fault: TransactionFault, enabled?: boolean) => void;
  /** Pauses the next signature: `requested` settles once asked, `release` signs it. */
  holdNextSignature: () => { requested: Promise<void>; release: () => void };
  othersTrade: (supplyChange: bigint) => void;
  /** The account's SDK; a visitor's is the same with no account selected. */
  sdk: FakeAeSdk;
  /** The sale as bctsl-sdk's init hands it to `sdk`. */
  saleFor: (sdk: FakeAeSdk) => FakeSale;
  tokenContract: TradeContract;
}

const revert = (reason: string) => new Error(`Invocation failed: "${reason}"`);

export function createFakeTokenSaleChain({
  account, token, sale, supply, ae, tokens = 0n, networkId = CONFIG.NETWORK,
}: {
  account: string;
  token: string;
  sale: string;
  supply: bigint;
  ae: bigint;
  tokens?: bigint;
  networkId?: string;
}): FakeTokenSaleChain {
  let allowance: bigint | undefined;
  let rejection: string | undefined;
  let hold: { onRequest: () => void; released: Promise<void> } | undefined;
  let txCount = 0;
  const pending = new Map<Encoded.TxHash, Settle>();
  const receipts = new Map<Encoded.TxHash, FakeReceipt>();
  const entrypoints = new Map<Encoded.Transaction, string>();
  const faults = new Set<TransactionFault>();
  const revertValue = (reason: string) => {
    const type = new TypeResolver().resolveType('string');
    return new ContractByteArrayEncoder().encodeWithType(reason, type);
  };
  const node = {
    getTopHeader: async () => ({ hash: `mh_snapshot${txCount}` }),
    getNetworkId: async () => networkId,
    getStatus: async () => ({ networkId, topBlockHeight: txCount, syncing: false }),
    getAccountByPubkeyAndHeight: async (address: string) => ({
      id: address,
      nonce: Math.max(0, ...[...receipts.values()].map(({ callerNonce }) => callerNonce)),
    }),
    postTransaction: async ({ tx }: { tx: Encoded.Transaction }) => {
      const txHash = buildTxHash(tx);
      const settle = pending.get(txHash);
      if (!settle) throw new Error('Fake transaction was not signed');
      pending.delete(txHash);
      const call = unpackTx(tx, Tag.SignedTx).encodedTx;
      if (call.tag !== Tag.ContractCallTx) throw new Error('Unexpected fake transaction');
      const receipt = {
        callerId: call.callerId,
        callerNonce: call.nonce,
        contractId: call.contractId,
        height: txCount,
        returnType: 'ok',
        log: [] as FakeEvent[],
        returnValue: '',
      };
      try {
        receipt.log = settle();
      } catch (error) {
        receipt.returnType = 'revert';
        receipt.returnValue = revertValue((error as Error).message);
      }
      receipts.set(txHash, receipt);
      if (faults.delete('broadcast')) throw new Error('Broadcast acknowledgement was lost');
      return { txHash };
    },
    getTransactionByHash: async (hash: Encoded.TxHash) => {
      if (faults.has('polling')) throw new Error('Transaction polling is unavailable');
      const receipt = receipts.get(hash);
      if (!receipt) throw Object.assign(new Error('Transaction not found'), { statusCode: 404 });
      return { hash, blockHash: `mh_snapshot${receipt.height}`, blockHeight: receipt.height };
    },
    getTransactionInfoByHash: async (hash: Encoded.TxHash) => {
      if (faults.has('receipt')) throw new Error('Transaction receipt is unavailable');
      return { callInfo: receipts.get(hash) };
    },
  };
  const signed: string[] = [];
  const signer = {
    address: account,
    signTransaction: async (unsigned: Encoded.Transaction) => {
      const method = entrypoints.get(unsigned);
      if (!method) throw new Error('Unexpected fake signing request');
      signed.push(method);
      if (hold) {
        const current = hold;
        hold = undefined;
        current.onRequest();
        await current.released;
      }
      if (rejection) throw new Error(rejection);
      txCount += 1;
      return buildTx({
        tag: Tag.SignedTx, encodedTx: unsigned, signatures: [new Uint8Array(64)],
      });
    },
  };

  const chain: Omit<FakeTokenSaleChain, 'saleFor' | 'tokenContract'> = {
    account,
    token,
    supply,
    ae,
    tokens,
    get allowance() { return allowance; },
    signed,
    rejectSignatures: (message) => { rejection = message; },
    failTransactionAt: (fault, enabled = true) => {
      if (enabled) faults.add(fault);
      else faults.delete(fault);
    },
    holdNextSignature: () => {
      let onRequest!: () => void;
      let release!: () => void;
      const requested = new Promise<void>((resolve) => { onRequest = resolve; });
      hold = { onRequest, released: new Promise<void>((resolve) => { release = resolve; }) };
      return { requested, release };
    },
    othersTrade: (supplyChange) => { chain.supply += supplyChange; },
    sdk: {
      address: account,
      _resolveAccount: () => signer,
      api: node,
      getContext: () => ({ onAccount: signer, onNode: node }),
      getBalance: async (address) => (address === account ? chain.ae : 0n).toString(),
      _accounts: { current: { [account]: {} } },
    },
  };

  async function submit(method: string, target: string, options: any, settle: Settle) {
    const unsigned = buildTx({
      tag: Tag.ContractCallTx,
      callerId: account as Encoded.AccountAddress,
      contractId: target as Encoded.ContractAddress,
      nonce: txCount + 1,
      ttl: txCount + (options.ttl ?? 20),
      amount: options.amount ?? 0,
      abiVersion: 3,
      gasLimit: 1000,
      gasPrice: 1000000000,
      callData: encode(new Uint8Array(), Encoding.ContractBytearray),
    });
    entrypoints.set(unsigned, method);
    const signWith = options.onAccount ?? signer;
    const rawTx: Encoded.Transaction = await signWith.signTransaction(unsigned, {
      ...options, networkId,
    });
    const hash = buildTxHash(rawTx);
    pending.set(hash, settle);
    await (options.onNode ?? node).postTransaction({ tx: rawTx });
    if (!options.waitMined) return { hash, rawTx };
    const result = receipts.get(hash)!;
    return {
      hash, rawTx, result, decodedEvents: result.log,
    };
  }

  function decodeEvents(events: FakeEvent[]) {
    if (faults.has('events')) throw new Error('Fake events could not be decoded');
    return events;
  }

  const simulated = () => ({
    result: { returnType: 'ok', gasUsed: 1000 },
    tx: { tag: 43, nonce: txCount + 1 },
  });
  const tokenContract = {
    // eslint-disable-next-line no-underscore-dangle
    _estimateGas: Contract.prototype._estimateGas,
    $options: { onNode: node, onAccount: signer, address: token },
    $decodeEvents: decodeEvents,
    balance: async (address: string) => ({
      decodedResult: address === account ? chain.tokens : 0n,
    }),
    $call: async (method: string, args: any[], options: any) => {
      if (method === 'meta_info') return { decodedResult: { decimals: 18n } };
      if (method === 'allowance') return { decodedResult: allowance };
      if (method === 'total_supply') return { decodedResult: chain.supply };
      if (options.callStatic) return simulated();
      return submit(method, token, options, () => {
        if (method === 'create_allowance') allowance = BigInt(args[1]);
        else if (method === 'change_allowance') allowance = (allowance || 0n) + BigInt(args[1]);
        else throw new Error(`Unexpected token write: ${method}`);
        return [];
      });
    },
  };
  const contract = {
    // eslint-disable-next-line no-underscore-dangle
    _estimateGas: Contract.prototype._estimateGas,
    $options: { onNode: node, onAccount: signer, address: sale },
    $decodeEvents: decodeEvents,
    $call: async (method: string, args: any[], options: any) => {
      if (method === 'token_contract') return { decodedResult: token };
      const amount = BigInt(args[0]);
      if (method === 'price') return { decodedResult: buyPrice(chain.supply, amount) };
      if (method === 'sell_return') return { decodedResult: sellReturn(chain.supply, amount) };
      if (options.callStatic) return simulated();
      return submit(method, sale, options, () => {
        const supplyBefore = chain.supply;
        if (method === 'buy') {
          const charged = buyPrice(chain.supply, amount);
          const sent = BigInt(options.amount);
          if (sent > chain.ae) throw new Error('Insufficient balance');
          if (sent < charged) throw revert('AE_AMOUNT_NOT_SUFFICIENT');
          chain.ae -= charged;
          chain.tokens += amount;
          chain.supply += amount;
          return [
            { name: 'Buy', args: [charged, charged - curvePrice(supplyBefore, amount), supplyBefore], contract: { address: sale } },
            { name: 'Mint', args: [account, amount], contract: { address: token } },
          ];
        }
        if (method !== 'sell') throw new Error(`Unexpected sale write: ${method}`);
        if ((allowance || 0n) < amount || chain.tokens < amount) throw revert('ALLOWANCE_NOT_EXISTENT');
        const paid = sellReturn(chain.supply, amount);
        if (paid < BigInt(args[1])) throw revert('MINIMAL_RETURN_NOT_MEET');
        allowance = (allowance || 0n) - amount;
        chain.tokens -= amount;
        chain.supply -= amount;
        chain.ae += paid;
        return [
          { name: 'Sell', args: [paid, supplyBefore], contract: { address: sale } },
          { name: 'Burn', args: [sale.replace('ct_', 'ak_'), amount], contract: { address: token } },
        ];
      });
    },
  };
  const saleContract: FakeSale = {
    address: sale,
    aeSdk: chain.sdk,
    contract: contract as unknown as TradeContract,
    tokenContractInstance: async () => tokenContract as unknown as TradeContract,
  };

  return Object.assign(chain, {
    tokenContract: tokenContract as unknown as TradeContract,
    saleFor: (sdk: FakeAeSdk) => ({
      ...saleContract,
      aeSdk: sdk,
      contract: { ...contract, $options: { ...contract.$options } } as unknown as TradeContract,
    }),
  });
}
