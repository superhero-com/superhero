import { Contract } from '@aeternity/aepp-sdk';
import { buyPrice, curvePrice, sellReturn } from './bondingCurveContract';

type FakeAeSdk = {
  address: string;
  _resolveAccount: () => { address: string };
  api: any;
  getContext: (options: any) => any;
  getBalance: (address: string) => Promise<string>;
  _accounts: { current: Record<string, object> };
};
type FakeSale = Record<string, any>;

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
  /** Entrypoints the wallet was asked to sign, in order. */
  signed: string[];
  rejectSignatures: (message: string) => void;
  /** Pauses the next signature: `requested` settles once asked, `release` signs it. */
  holdNextSignature: () => { requested: Promise<void>; release: () => void };
  othersTrade: (supplyChange: bigint) => void;
  /** The account's SDK; a visitor's is the same with no account selected. */
  sdk: FakeAeSdk;
  /**
   * The sale as bctsl-sdk's init hands it to `sdk`. Like the AeSdk, it refuses an SDK
   * without a selected account, even though quoting only dry-runs.
   */
  saleFor: (sdk: FakeAeSdk) => FakeSale;
  tokenContract: FakeSale;
}

const revert = (reason: string) => new Error(`Invocation failed: "${reason}"`);

export function createFakeTokenSaleChain({
  account, token, sale, supply, ae, tokens = 0n,
}: {
  account: string; token: string; sale: string; supply: bigint; ae: bigint; tokens?: bigint;
}): FakeTokenSaleChain {
  let allowance: bigint | undefined;
  let rejection: string | undefined;
  let hold: { onRequest: () => void; released: Promise<void> } | undefined;
  let txCount = 0;
  const node = { getTopHeader: async () => ({ hash: `mh_snapshot${txCount}` }) };

  const chain: Omit<FakeTokenSaleChain, 'saleFor' | 'tokenContract'> = {
    account,
    token,
    supply,
    ae,
    tokens,
    signed: [],
    rejectSignatures: (message) => { rejection = message; },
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
      _resolveAccount: () => ({ address: account }),
      api: node,
      getContext: () => ({ onAccount: { address: account }, onNode: node }),
      getBalance: async (address) => (address === account ? chain.ae : 0n).toString(),
      _accounts: { current: { [account]: {} } },
    },
  };

  async function sign(entrypoint: string) {
    chain.signed.push(entrypoint);
    if (hold) {
      const current = hold;
      hold = undefined;
      current.onRequest();
      await current.released;
    }
    if (rejection) throw new Error(rejection);
    txCount += 1;
    return `th_${entrypoint}${txCount}`;
  }

  const simulated = () => ({ result: { returnType: 'ok', gasUsed: 1000 }, tx: { tag: 43, nonce: txCount + 1 } });
  const tokenContract = {
    // eslint-disable-next-line no-underscore-dangle
    _estimateGas: Contract.prototype._estimateGas,
    $options: { onNode: node, onAccount: { address: account } },
    balance: async (address: string) => ({ decodedResult: address === account ? chain.tokens : 0n }),
    $call: async (method: string, args: any[], options: any) => {
      if (method === 'meta_info') return { decodedResult: { decimals: 18n } };
      if (method === 'allowance') return { decodedResult: allowance };
      if (options.callStatic) return simulated();
      const hash = await sign(method);
      if (method === 'create_allowance') allowance = BigInt(args[1]);
      else if (method === 'change_allowance') allowance = (allowance || 0n) + BigInt(args[1]);
      else throw new Error(`Unexpected token write: ${method}`);
      return { hash, result: { returnType: 'ok' } };
    },
  };
  const contract = {
    // eslint-disable-next-line no-underscore-dangle
    _estimateGas: Contract.prototype._estimateGas,
    $options: { onNode: node, onAccount: { address: account } },
    $call: async (method: string, args: any[], options: any) => {
      if (method === 'token_contract') return { decodedResult: token };
      const amount = BigInt(args[0]);
      if (method === 'price') return { decodedResult: buyPrice(chain.supply, amount) };
      if (method === 'sell_return') return { decodedResult: sellReturn(chain.supply, amount) };
      if (options.callStatic) return simulated();
      const hash = await sign(method);
      const supplyBefore = chain.supply;
      if (method === 'buy') {
        const charged = buyPrice(chain.supply, amount);
        const sent = BigInt(options.amount);
        if (sent > chain.ae) throw new Error('Insufficient balance');
        if (sent < charged) throw revert('AE_AMOUNT_NOT_SUFFICIENT');
        chain.ae -= charged;
        chain.tokens += amount;
        chain.supply += amount;
        return {
          hash,
          result: { returnType: 'ok' },
          decodedEvents: [
            { name: 'Buy', args: [charged, charged - curvePrice(supplyBefore, amount), supplyBefore] },
            { name: 'Mint', args: [account, amount], contract: { address: token } },
          ],
        };
      }
      if (method !== 'sell') throw new Error(`Unexpected sale write: ${method}`);
      if ((allowance || 0n) < amount || chain.tokens < amount) throw revert('ALLOWANCE_NOT_EXISTENT');
      const paid = sellReturn(chain.supply, amount);
      if (paid < BigInt(args[1])) throw revert('MINIMAL_RETURN_NOT_MEET');
      allowance = (allowance || 0n) - amount;
      chain.tokens -= amount;
      chain.supply -= amount;
      chain.ae += paid;
      return {
        hash,
        result: { returnType: 'ok' },
        decodedEvents: [
          { name: 'Sell', args: [paid, supplyBefore] },
          { name: 'Burn', args: [sale.replace('ct_', 'ak_'), amount], contract: { address: token } },
        ],
      };
    },
  };
  const saleContract: FakeSale = {
    address: sale,
    aeSdk: chain.sdk,
    contract,
    bondingCurveContract: async () => ({ instance: {} }),
    tokenContractInstance: async () => tokenContract,
  };

  return Object.assign(chain, {
    tokenContract,
    saleFor: (sdk: FakeAeSdk) => {
      // eslint-disable-next-line no-underscore-dangle
      if (!Object.keys(sdk._accounts.current).length) {
        throw new TypeError(
          'Account should be an address (ak-prefixed string), or instance of AccountBase, got undefined instead',
        );
      }
      return saleContract;
    },
  });
}
