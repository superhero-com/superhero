import { atom } from 'jotai';
import { Decimal } from '@/libs/decimal';

type TransactionType = 'create-token' | null;

export const transactionTypeAtom = atom<TransactionType>(null as TransactionType);

interface CreateTokenDetails {
  tokenName: string;
  inputMode: 'AE' | 'TOKEN';
  aeAmount?: string;
  tokenAmount?: string;
  estimatedCost?: Decimal;
  estimatedTokens?: Decimal;
  costUnits?: bigint;
  networkFee?: bigint;
}

export const createTokenDetailsAtom = atom<CreateTokenDetails | null>(
  null as CreateTokenDetails | null,
);
