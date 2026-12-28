import type { PriceDto, TransactionDto } from '@/api/generated';

// The HTTP API and token-history socket use different names for the same
// fields. A live trade can arrive before it has a database ID.
export type TransactionRow = Pick<TransactionDto, 'tx_hash' | 'tx_type' | 'volume' | 'created_at'>
& Partial<Pick<TransactionDto, 'account' | 'price' | 'price_data' | 'spent_amount_data'>> & {
  id?: string | number;
  address?: string;
  unit_price?: PriceDto;
  buy_price?: PriceDto;
  amount?: PriceDto;
};

export type NormalizedTransaction = TransactionRow & NormalizedTransactionFields;

type NormalizedTransactionFields = {
  address: string;
  price_data: PriceDto;
  spent_amount_data: PriceDto;
};

const EMPTY_PRICE_DATA: PriceDto = Object.freeze({
  ae: 0,
  usd: 0,
  eur: 0,
  aud: 0,
  brl: 0,
  cad: 0,
  chf: 0,
  gbp: 0,
  xau: 0,
});

export function normalizeTransaction<T extends TransactionRow>(
  transaction: T,
): T & NormalizedTransactionFields {
  return {
    ...transaction,
    address: transaction?.address || transaction?.account || '',
    price_data: transaction?.price_data
      ?? transaction?.unit_price
      ?? transaction?.buy_price
      ?? EMPTY_PRICE_DATA,
    spent_amount_data: transaction?.spent_amount_data
      ?? transaction?.amount
      ?? EMPTY_PRICE_DATA,
  };
}
