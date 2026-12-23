import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import type { Contract, ContractMethodsBase, Encoded } from '@aeternity/aepp-sdk';
import type { QueryClient } from '@tanstack/react-query';
import { TxPayloadType } from '@/features/transaction-notification';
import { OWNED_TOKENS_QUERY_KEY } from '@/hooks/useOwnedTokens';
import { track } from '@/lib/journey';
import { trackTokenTrade } from '../utils/pendingTrades';
import { formatTradeUnits } from './exactTokenTradeQuote';
import type {
  PendingTradeTransaction, TradeReceipt, TradeTransactionScope, TradeTransactionStep,
} from './tradeTransactionRecovery';

type TradeContract = Contract<ContractMethodsBase>;

export function getTradePayload(
  tokenName: string,
  tokenSymbol: string,
  saleAddress: string,
  step: TradeTransactionStep,
  amount = '',
  sellCancelled = false,
) {
  if (step === 'approval') {
    return {
      type: TxPayloadType.ApproveAllowance,
      tokenName,
      tokenSymbol,
      amount,
      showApprovedAmount: Boolean(amount),
      stepNumber: 1,
      totalSteps: 2,
      ...(sellCancelled ? { sellCancelled } : {}),
    };
  }
  return {
    type: step === 'buy' ? TxPayloadType.BuyToken : TxPayloadType.SellToken,
    tokenName,
    tokenSymbol,
    saleAddress,
  };
}

export function refreshTrade(queryClient: QueryClient, scope: TradeTransactionScope) {
  const { networkId, account, saleAddress } = scope;
  // Invalidating would keep the balance from before the trade usable until the new one arrives,
  // and let a first read still in progress answer with it.
  queryClient.resetQueries({ queryKey: ['tokenTrade', 'balance', networkId, account, saleAddress] });
  queryClient.resetQueries({ queryKey: ['tokenTrade', 'aeBalance', networkId, account] });
  queryClient.invalidateQueries({ queryKey: ['tokenTrade', 'supply', networkId, saleAddress] });
  queryClient.invalidateQueries({
    queryKey: ['TokensService.findByAddress'],
    predicate: ({ state }) => (
      (state.data as { sale_address?: string } | undefined)?.sale_address === saleAddress
    ),
  });
  queryClient.invalidateQueries({ queryKey: ['TransactionsService.listTransactions', saleAddress] });
  queryClient.invalidateQueries({ queryKey: ['MiddlewareService.getTxsByScope', saleAddress] });
  queryClient.invalidateQueries({ queryKey: [...OWNED_TOKENS_QUERY_KEY, account] });
}

export function recordTradeCompletion({
  account, hash, saleAddress, step,
}: PendingTradeTransaction) {
  if (step === 'approval') return;
  trackTokenTrade({
    account, txHash: hash, saleAddress, side: step,
  });
  track(step === 'buy' ? 'token_buy_done' : 'token_sell_done');
}

/**
 * What a verified receipt says about its trade: the amounts settled, or why it
 * reverted. `contract` is the sale, whose interface also declares the token's events.
 */
export function decodeTradeReceipt(
  { step, saleAddress, token }: PendingTradeTransaction,
  receipt: TradeReceipt,
  contract?: Pick<TradeContract, '$decodeEvents'>,
): { settled?: { ae: string; tokens: string }; revertReason?: string } {
  if (receipt.returnType === 'revert') {
    try {
      const type = new TypeResolver().resolveType('string');
      const value = receipt.returnValue as Encoded.ContractBytearray;
      return { revertReason: new ContractByteArrayEncoder().decodeWithType(value, type) };
    } catch {
      return {};
    }
  }
  if (receipt.returnType !== 'ok' || step === 'approval' || !token || !contract) return {};
  try {
    const events = contract.$decodeEvents(receipt.log as Parameters<TradeContract['$decodeEvents']>[0], {
      omitUnknown: true,
    });
    const trade = events.find((event) => (
      event.name === (step === 'buy' ? 'Buy' : 'Sell') && event.contract.address === saleAddress
    ));
    const supply = events.find((event) => (
      event.name === (step === 'buy' ? 'Mint' : 'Burn') && event.contract.address === token.address
    ));
    const count = supply && BigInt(String(supply.args[1]));
    if (trade && count && count > 0n) {
      return {
        settled: {
          ae: formatTradeUnits(BigInt(String(trade.args[0]))),
          tokens: formatTradeUnits(count, token.decimals),
        },
      };
    }
  } catch {
    // A verified receipt can carry events that do not decode; it still confirms the trade.
  }
  return {};
}
