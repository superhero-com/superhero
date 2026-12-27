import { DexService } from '@/api/generated';
import type { PairTransactionDto } from '@/api/generated';
import { CONFIG } from '@/config';
import { getPairState, ACI, type Aex9ContractApi } from '@/libs/dex';
import { initializeContractTyped } from '@/libs/initializeContractTyped';

type Page = {
  items: PairTransactionDto[];
  meta:{totalPages:number; totalItems:number};
};

const methods = ['add_liquidity', 'add_liquidity_ae', 'remove_liquidity', 'remove_liquidity_ae'];

export async function getPoolActivity(account: string, signal: AbortSignal) {
  const series = await Promise.all(methods.map(async (txType) => {
    const load = async (page:number) => {
      signal.throwIfAborted();
      const response = await DexService.listAllPairTransactions({
        accountAddress: account, page, txType, orderBy: 'created_at', orderDirection: 'DESC', limit: 100,
      }) as unknown as Page;
      if (!Array.isArray(response.items) || !Number.isInteger(response.meta?.totalPages)
        || response.items.some((row) => row.account_address !== account || row.tx_type !== txType
          || !row.pair?.address || !row.pair.token0?.address || !row.pair.token1?.address)) throw new Error('Unverified account history');
      return response;
    };
    const first = await load(1);
    const pages = Array.from({ length: Math.max(0, first.meta.totalPages - 1) }, (_, i) => i + 2);
    const rows = await pages.reduce(async (prev, page) => (
      (await prev).concat((await load(page)).items)
    ), Promise.resolve(first.items));
    if (rows.length !== first.meta.totalItems
      || new Set(rows.map((row) => row.tx_hash)).size !== rows.length) {
      throw new Error('Incomplete account history');
    }
    return rows;
  }));
  return series.flat().sort((a, b) => b.block_height - a.block_height
    || Date.parse(b.created_at) - Date.parse(a.created_at));
}

// Outside transfers change the cost basis. An incomplete transfer index is not
// evidence of a complete position, so only show amounts when we cannot reconcile.
export async function checkTransfers(
  pair: string,
  account: string,
  history: PairTransactionDto[],
  signal: AbortSignal,
) {
  // Mint emits a Mint event. Each withdrawal must transfer LP tokens from
  // this account to the pair before burning them. Match both directions.
  const withdrawals = new Set(history.filter((row) => row.tx_type.startsWith('remove_liquidity'))
    .map((row) => row.tx_hash));
  const destination = pair.replace(/^ct_/, 'ak_');
  const base = (CONFIG.MIDDLEWARE_URL || '').replace(/\/$/, '');
  const path = `/v3/aex9/${encodeURIComponent(pair)}/transfers`;
  const query = new URLSearchParams({ account, limit: '100' });
  const seen = new Set<string>();
  const read = async (url:string):Promise<boolean> => {
    if (seen.has(url) || !url.startsWith(`${path}?`)) return false;
    seen.add(url);
    const response = await fetch(base + url, { signal });
    if (!response.ok) return false;
    const page = await response.json();
    if (!Array.isArray(page.data) || !page.data.every((row: {
      sender:string; recipient:string; tx_hash:string; contract_id:string;
    }) => row.contract_id === pair && row.sender === account && row.recipient === destination
      && withdrawals.delete(row.tx_hash))) return false;
    return page.next ? read(page.next) : withdrawals.size === 0;
  };
  return read(`${path}?${query}`);
}

export async function positionSnapshot(
  sdk: Parameters<typeof initializeContractTyped>[0],
  address:string,
  account:string,
  history:PairTransactionDto[],
  signal:AbortSignal,
) {
  const contract = await initializeContractTyped<Aex9ContractApi>(sdk, {
    aci: ACI.AEX9, address,
  });
  const [state, balance, verified] = await Promise.all([
    getPairState(sdk, address),
    contract.balance(account),
    checkTransfers(address, account, history, signal).catch(() => false),
  ]);
  if (balance.decodedResult === undefined) throw new Error('LP balance unavailable');
  return { live: { ...state, balance: BigInt(balance.decodedResult ?? 0) }, verified };
}
