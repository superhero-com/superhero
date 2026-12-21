import type { ExactTokenTradeQuote } from './exactTokenTradeQuote';
import type { TradeTransactionScope } from './tradeTransactionRecovery';

export interface SubmittedTokenOrder
  extends Readonly<TradeTransactionScope>, Readonly<ExactTokenTradeQuote> {
  readonly tokenAddress: string;
  readonly tokenName: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly side: 'buy' | 'sell';
  readonly inputSide: 'pay' | 'receive';
  readonly input: string;
  readonly slippage: number;
}

export type TradeConfirmation = Readonly<{
  order: SubmittedTokenOrder;
  step: 'buy' | 'sell';
} | {
  order: SubmittedTokenOrder;
  step: 'approval';
  /** The sale's limit before this approval; afterwards it is `order.tokenAmount`. */
  allowance: bigint;
}>;
