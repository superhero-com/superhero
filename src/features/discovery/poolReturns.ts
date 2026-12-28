import BigNumber from 'bignumber.js';
import type { PairDto, PairTransactionDto } from '@/api/generated';

// Preserve contract units until after computing the pro-rata withdrawal. A pair can
// mix tokens with different decimals, so prices and comparisons use whole units.
const Decimal = BigNumber.clone({ DECIMAL_PLACES: 64 });
type Basket = [BigNumber, BigNumber];
export type Movement = {
  kind: 'deposit'|'withdraw';
  hash: string;
  date: string;
  assets: Basket;
};
export type Snapshot = {
  token0:string; token1:string; reserve0:bigint; reserve1:bigint; totalSupply:bigint;
  balance: bigint;
};
const empty = (): Basket => [new Decimal(0), new Decimal(0)];
const plus = (a: Basket, b: Basket): Basket => [a[0].plus(b[0]), a[1].plus(b[1])];
const units = (basket: Basket) => basket[0].times(basket[1]).sqrt();
const big = (v:string|bigint, decimals:number) => new Decimal(v.toString()).shiftedBy(-decimals);

export function poolReturns(
  pair: PairDto,
  rows:PairTransactionDto[],
  live:Snapshot|null,
  quote:0|1,
  verified:boolean,
) {
  const tokens = [pair.token0, pair.token1];
  const [a, b] = tokens;
  const deposits = empty();
  const withdrawals = empty();
  const movements:Movement[] = [];
  let valid = verified;
  const hashes = new Set<string>();
  let contributed = new Decimal(0);
  let redeemed = new Decimal(0);
  const precision = tokens.every(({ decimals }) => Number.isInteger(decimals)
    && decimals >= 0 && decimals <= 36);
  const assets = (x:string|bigint, y:string|bigint):Basket => (
    [big(x, a.decimals), big(y, b.decimals)]
  );
  rows.forEach((row) => {
    const event = row.pair_mint_info;
    const adding = row.tx_type.startsWith('add_liquidity');
    if (!precision || !event || event.type !== (adding ? 'PairMint' : 'PairBurn')
      || row.pair?.address !== pair.address || !row.tx_hash || hashes.has(row.tx_hash)
      || row.pair.token0?.address !== a.address || row.pair.token1?.address !== b.address
      || !/^\d+$/.test(event.amount0) || !/^\d+$/.test(event.amount1)) {
      valid = false;
      return;
    }
    hashes.add(row.tx_hash);
    const amounts = assets(event.amount0, event.amount1);
    if (amounts.some((v) => !v.gt(0))) {
      valid = false;
      return;
    }
    const bucket = adding ? deposits : withdrawals;
    bucket[0] = bucket[0].plus(amounts[0]);
    bucket[1] = bucket[1].plus(amounts[1]);
    if (adding) contributed = contributed.plus(units(amounts));
    else redeemed = redeemed.plus(units(amounts));
    movements.push({
      hash: row.tx_hash,
      date: row.created_at,
      assets: amounts,
      kind: adding ? 'deposit' : 'withdraw',
    });
  });
  const history = {
    deposits, withdrawals, movements, incomplete: movements.length !== rows.length,
  };
  const missing = { ...history, current: null, comparison: null };
  if (!precision || !live || live.token0 !== a.address || live.token1 !== b.address
    || live.totalSupply <= 0n || live.reserve0 <= 0n || live.reserve1 <= 0n
    || live.balance < 0n || live.balance > live.totalSupply) return missing;
  const current = assets(
    (live.reserve0 * live.balance) / live.totalSupply,
    (live.reserve1 * live.balance) / live.totalSupply,
  );
  if (!valid || !contributed.isPositive() || contributed.isZero()
    || (live.balance === 0n && redeemed.isZero())) return { ...missing, current };
  const reserves = assets(live.reserve0, live.reserve1);
  const price = reserves[quote].div(reserves[1 - quote]);
  const value = (basket:Basket) => basket[quote].plus(basket[1 - quote].times(price));
  const holding = value(deposits);
  const actual = value(plus(current, withdrawals));
  // For x*y=k liquidity, sqrt(k) is invariant to a fee-free price move.
  // Measure its growth across all contributions and redemptions, then mark
  // the difference to the current price. Includes rounding, dilution and donations.
  const growth = units(current).plus(redeemed).minus(contributed);
  const earned = growth.times(2).times(price.sqrt());
  const difference = actual.minus(holding);
  const comparison = holding.gt(0) && price.gt(0) ? {
    holding, actual, difference, earned, price, percent: difference.div(holding).times(100),
  } : null;
  return { ...history, current, comparison };
}
