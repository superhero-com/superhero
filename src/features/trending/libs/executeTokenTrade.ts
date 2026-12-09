import {
  Contract, ContractMethodsBase, Encoded, Tag,
} from '@aeternity/aepp-sdk';
import { type BondingCurveTokenSale, tokenContractInstance } from 'bctsl-sdk';
import BigNumber from 'bignumber.js';

type TradeContract = Contract<ContractMethodsBase>;
type CallOptions = NonNullable<Parameters<TradeContract['$call']>[2]>;

export class TradeQuoteChangedError extends Error {
  constructor() {
    super('The price changed beyond your allowed slippage. Review the quote and try again.');
    this.name = 'TradeQuoteChangedError';
  }
}

function positiveAmount(value: number | string): BigNumber {
  const amount = new BigNumber(value);
  if (!amount.isFinite() || !amount.isPositive() || amount.isZero()) {
    throw new Error('Enter a valid amount');
  }
  return amount;
}

function slippageMultiplier(slippage: number, side: 'buy' | 'sell'): BigNumber {
  if (!Number.isFinite(slippage) || slippage < 0 || slippage > 50) {
    throw new Error('Invalid slippage');
  }
  return new BigNumber(1)[side === 'buy' ? 'plus' : 'minus'](new BigNumber(slippage).div(100));
}

async function snapshot(contract: TradeContract) {
  const { hash } = await contract.$options.onNode.getTopHeader();
  if (!hash || !/^(mh|kh)_/.test(hash)) throw new Error('Current chain state is unavailable. Try again.');
  return { top: hash as Encoded.KeyBlockHash | Encoded.MicroBlockHash, callStatic: true, omitUnknown: true } as const;
}

async function tokenAmount(sale: BondingCurveTokenSale, count: number | string) {
  const { decodedResult: address } = await sale.contract.$call('token_contract', [], await snapshot(sale.contract));
  const token = await tokenContractInstance(sale.aeSdk, address);
  token.$options.onAccount = sale.contract.$options.onAccount;
  token.$options.onNode = sale.contract.$options.onNode;
  const { decodedResult } = await token.$call('meta_info', [], await snapshot(token));
  const decimals = Number(decodedResult.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error('Invalid token decimals');
  }
  const amount = positiveAmount(count).shiftedBy(decimals);
  if (!amount.isInteger()) throw new Error('Too many token decimal places');
  return { token, amount: amount.toFixed(0) };
}

function assertTradeContext(sale: BondingCurveTokenSale) {
  if (sale.aeSdk.address !== sale.contract.$options.onAccount?.address
    || sale.aeSdk.api !== sale.contract.$options.onNode) {
    throw new Error('Wallet or network changed. Review the trade and try again.');
  }
}

/**
 * Read the account nonce and simulate against the SAME block. The SDK otherwise
 * reads latest account state and dry-runs at latest independently; a mined
 * allowance between those reads can make the simulation's nonce already used.
 * Pass the simulated gas to the single write, avoiding another unpinned gas
 * dry-run. Let the SDK get a fresh, pending-aware nonce for that write. Never
 * retry signing or submission on a nonce/transport error.
 */
async function submitPrepared(
  contract: TradeContract,
  method: string,
  args: unknown[],
  sale: BondingCurveTokenSale,
  options: CallOptions = {},
) {
  const simulation = await contract.$call(method, args, {
    ...options,
    ...await snapshot(contract),
  });
  if (simulation.result?.returnType !== 'ok' || simulation.tx.tag !== Tag.ContractCallTx) {
    throw new Error('Trade simulation did not succeed');
  }
  assertTradeContext(sale);
  const result = await contract.$call(method, args, {
    ...options,
    callStatic: false,
    gasLimit: Math.floor(simulation.result.gasUsed * 1.25),
    omitUnknown: true,
    waitMined: true,
    confirm: false,
  });
  if (result.result?.returnType !== 'ok') throw new Error('Trade execution was not verified');
  return result;
}

/** Cap the signed attachment at the accepted AE quote plus its slippage. */
export async function buyWithBudget(
  sale: BondingCurveTokenSale,
  count: number | string,
  quotedAe: number | string,
  slippage: number,
) {
  const maximum = positiveAmount(quotedAe).shiftedBy(18)
    .times(slippageMultiplier(slippage, 'buy')).integerValue(BigNumber.ROUND_DOWN);
  const { amount } = await tokenAmount(sale, count);
  const { decodedResult: price } = await sale.contract.$call('price', [amount], await snapshot(sale.contract));
  if (new BigNumber(price.toString()).gt(maximum)) throw new TradeQuoteChangedError();
  // The contract enforces this same cap even if supply changes while the user
  // is in the wallet. Network fees are separate from the purchase budget.
  return submitPrepared(sale.contract, 'buy', [amount], sale, { amount: maximum.toFixed(0) });
}

/** Re-read allowance on every attempt so an already mined approval is reused. */
export async function ensureSellAllowance(
  sale: BondingCurveTokenSale,
  count: number | string,
  onApprovalRequired: () => void,
) {
  const { token, amount } = await tokenAmount(sale, count);
  const beneficiary = sale.address.replace(/^ct_/, 'ak_');
  const { decodedResult: allowance } = await token.$call('allowance', [{
    from_account: sale.contract.$options.onAccount?.address,
    for_account: beneficiary,
  }], await snapshot(token));
  if (allowance != null && new BigNumber(allowance.toString()).gte(amount)) return amount;
  onApprovalRequired();
  if (allowance == null) {
    await submitPrepared(token, 'create_allowance', [beneficiary, amount], sale);
  } else {
    await submitPrepared(token, 'change_allowance', [beneficiary, new BigNumber(amount).minus(allowance.toString()).toFixed(0)], sale);
  }
  return amount;
}

export async function sellWithMinimumReturn(
  sale: BondingCurveTokenSale,
  amount: string,
  quotedAe: number | string,
  slippage: number,
) {
  const minimum = positiveAmount(quotedAe).shiftedBy(18)
    .times(slippageMultiplier(slippage, 'sell')).integerValue(BigNumber.ROUND_UP);
  const { decodedResult: expectedReturn } = await sale.contract.$call('sell_return', [amount], await snapshot(sale.contract));
  if (new BigNumber(expectedReturn.toString()).lt(minimum)) throw new TradeQuoteChangedError();
  return submitPrepared(sale.contract, 'sell', [amount, minimum.toFixed(0)], sale);
}
