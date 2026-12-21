/* eslint-disable max-classes-per-file */
import type { Contract, ContractMethodsBase, Encoded } from '@aeternity/aepp-sdk';
import type { BondingCurveTokenSale } from 'bctsl-sdk';
import type { SubmittedTokenOrder, TradeConfirmation } from './submittedTokenOrder';
import { isSigningSaleCurrent } from './tokenTradeContract';
import {
  TradeMarketBusyError, TradeTransactionPendingError, waitForTradeSettlement,
  withTradeSubmissionLock,
  type LockedTradeSubmit, type PendingTradeTransaction,
} from './tradeTransactionRecovery';

type TradeContract = Contract<ContractMethodsBase>;
type CallOptions = NonNullable<Parameters<TradeContract['$call']>[2]>;
type Submission = {
  confirmation: TradeConfirmation;
  onSigning: (confirmation: TradeConfirmation) => void;
  assertCurrent: () => void;
  onBroadcast?: (transaction: PendingTradeTransaction) => void;
  submit: LockedTradeSubmit;
};

export class TradeQuoteChangedError extends Error {
  constructor() {
    super('The price changed beyond your allowed slippage. Review the quote and try again.');
    this.name = 'TradeQuoteChangedError';
  }
}

/** The sell after an approval did not start: the form says why; the banner showed the approval. */
export class TradeSellNotStartedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TradeSellNotStartedError';
  }
}

async function snapshot(contract: TradeContract) {
  const { hash } = await contract.$options.onNode.getTopHeader();
  if (!hash || !/^(mh|kh)_/.test(hash)) throw new Error('Current chain state is unavailable. Try again.');
  return {
    top: hash as Encoded.KeyBlockHash | Encoded.MicroBlockHash,
    callStatic: true,
    omitUnknown: true,
  } as const;
}

async function resolveTradeToken(sale: BondingCurveTokenSale, order: SubmittedTokenOrder) {
  const top = await snapshot(sale.contract);
  const { decodedResult: address } = await sale.contract.$call('token_contract', [], top);
  if (address !== order.tokenAddress) throw new Error('The sale token changed. Review the trade and try again.');
  const token = await sale.tokenContractInstance();
  if (token.$options.address !== address) throw new Error('The sale token changed. Review the trade and try again.');
  const { onAccount, onNode } = sale.contract.$options;
  const { decodedResult } = await token.$call('meta_info', [], { ...top, onAccount, onNode });
  if (Number(decodedResult.decimals) !== order.decimals) {
    throw new Error('The token precision changed. Review the trade and try again.');
  }
  return token;
}

function assertTradeContext(sale: BondingCurveTokenSale) {
  if (!isSigningSaleCurrent(sale)) {
    throw new Error('Wallet or network changed. Review the trade and try again.');
  }
}

async function submitPrepared(
  contract: TradeContract,
  method: string,
  args: unknown[],
  sale: BondingCurveTokenSale,
  submission: Submission,
  options: CallOptions = {},
) {
  const { onNode, onAccount } = sale.contract.$options;
  // Pin gas estimation and its nonce lookup to the same block.
  // eslint-disable-next-line no-underscore-dangle
  const gasLimit = await contract._estimateGas(method, args, {
    ...options, ...await snapshot(sale.contract), onNode, onAccount,
  });
  const assertCurrent = () => {
    assertTradeContext(sale);
    submission.assertCurrent();
  };
  assertCurrent();
  const { confirmation, onSigning, submit } = submission;
  const callOptions = {
    ...options,
    onNode,
    onAccount,
    callStatic: false,
    gasLimit,
    omitUnknown: true,
    tradeConfirmation: confirmation,
  };
  onSigning(confirmation);
  return submit(
    confirmation.step,
    contract,
    method,
    args,
    callOptions,
    assertCurrent,
    submission.onBroadcast,
  );
}

export async function buyWithBudget(
  sale: BondingCurveTokenSale,
  amount: bigint,
  maximum: bigint,
  submission: Submission,
) {
  const { decodedResult: price } = await sale.contract.$call('price', [amount.toString()], await snapshot(sale.contract));
  if (BigInt(price) > maximum) throw new TradeQuoteChangedError();
  return submitPrepared(sale.contract, 'buy', [amount.toString()], sale, submission, {
    amount: maximum.toString(),
  });
}

const saleSpender = (sale: BondingCurveTokenSale) => sale.address.replace(/^ct_/, 'ak_');

async function readSellAllowance(sale: BondingCurveTokenSale, token: TradeContract) {
  const { onAccount, onNode } = sale.contract.$options;
  const { decodedResult: allowance } = await token.$call('allowance', [{
    from_account: onAccount?.address,
    for_account: saleSpender(sale),
  }], { ...await snapshot(sale.contract), onAccount, onNode });
  return allowance == null ? undefined : BigInt(allowance);
}

/**
 * Sets the sale's limit to exactly `amount`, so nothing is left for it to spend
 * once the sell completes. Returns the approval's broadcast, if one was needed.
 */
export async function ensureSellAllowance(
  sale: BondingCurveTokenSale,
  token: TradeContract,
  amount: bigint,
  submitApproval: (allowance: bigint) => Submission,
) {
  const allowance = await readSellAllowance(sale, token);
  if (allowance === amount) return undefined;
  // A change below zero lowers a larger leftover limit to the amount.
  const change = amount - (allowance ?? 0n);
  return submitPrepared(
    token,
    allowance === undefined ? 'create_allowance' : 'change_allowance',
    [saleSpender(sale), change.toString()],
    sale,
    submitApproval(allowance ?? 0n),
  );
}

async function validateSellReturn(sale: BondingCurveTokenSale, amount: bigint, minimum: bigint) {
  const { decodedResult } = await sale.contract.$call('sell_return', [amount.toString()], await snapshot(sale.contract));
  if (BigInt(decodedResult) < minimum) throw new TradeQuoteChangedError();
}

export async function sellWithMinimumReturn(
  sale: BondingCurveTokenSale,
  amount: bigint,
  minimum: bigint,
  submission: Submission,
) {
  await validateSellReturn(sale, amount, minimum);
  return submitPrepared(sale.contract, 'sell', [amount.toString(), minimum.toString()], sale, submission);
}

export async function executeSubmittedTrade(
  sale: BondingCurveTokenSale,
  order: SubmittedTokenOrder,
  onSigning: Submission['onSigning'],
  assertOrderCurrent: Submission['assertCurrent'],
  onBroadcast?: Submission['onBroadcast'],
  signal?: AbortSignal,
): Promise<void> {
  const {
    networkId, account, saleAddress, tokenAmount, aeLimit, side,
  } = order;
  const scope = { networkId, account, saleAddress };
  const assertCurrent = () => {
    signal?.throwIfAborted();
    assertOrderCurrent();
  };
  const sent: { approval?: PendingTradeTransaction; token?: TradeContract } = {};
  const submission = (submit: LockedTradeSubmit, confirmation: TradeConfirmation): Submission => ({
    confirmation,
    onSigning,
    assertCurrent,
    onBroadcast: (transaction) => {
      if (transaction.step === 'approval') sent.approval = transaction;
      onBroadcast?.(transaction);
    },
    submit,
  });
  const sell = (submit: LockedTradeSubmit) => (
    sellWithMinimumReturn(sale, tokenAmount, aeLimit, submission(submit, { order, step: 'sell' }))
  );
  let approval: PendingTradeTransaction | undefined;
  try {
    approval = await withTradeSubmissionLock(scope, async (submit) => {
      assertCurrent();
      const token = await resolveTradeToken(sale, order);
      sent.token = token;
      assertCurrent();
      if (side === 'buy') {
        await buyWithBudget(sale, tokenAmount, aeLimit, submission(submit, { order, step: side }));
        return undefined;
      }
      await validateSellReturn(sale, tokenAmount, aeLimit);
      const transaction = await ensureSellAllowance(sale, token, tokenAmount, (allowance) => (
        submission(submit, { order, step: 'approval', allowance })
      ));
      if (transaction) return transaction;
      assertCurrent();
      await sell(submit);
      return undefined;
    }, signal);
  } catch (error) {
    // A broadcast whose response was lost settles like any other, so the sell can still follow it.
    if (!(error instanceof TradeTransactionPendingError) || !sent.approval
      || error.transaction.hash !== sent.approval.hash) throw error;
    approval = sent.approval;
  }
  const { token } = sent;
  if (!approval || !token) return;

  const settlement = await waitForTradeSettlement(approval, signal);
  if (settlement && settlement.state !== 'confirmed') {
    throw new TradeSellNotStartedError('The approval did not complete, so the sell was not sent.');
  }
  let started = false;
  try {
    await withTradeSubmissionLock(scope, async (submit) => {
      started = true;
      assertCurrent();
      if (await readSellAllowance(sale, token) !== tokenAmount) {
        throw new TradeSellNotStartedError(
          'The allowance does not match this sell, so it was not sent. Review the trade and try again.',
        );
      }
      assertCurrent();
      await sell(submit);
    }, signal);
  } catch (error) {
    const taken = error instanceof TradeMarketBusyError
      || error instanceof TradeTransactionPendingError;
    if (!started && taken) {
      throw new TradeSellNotStartedError(
        'The allowance is set, but another trade started first. Submit again to sell.',
      );
    }
    throw error;
  }
}
