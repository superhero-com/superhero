import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import type { Encoded, Node } from '@aeternity/aepp-sdk';
import { observeTransaction, SentTransaction, TransactionReceipt } from '@/libs/sentTransaction';
import { VOTE_EXPIRED, VOTE_REPLACED } from './daoErrors';

export interface SentVoteScope {
  networkId: string;
  account: string;
  saleAddress: string;
}

/** A paid `add_vote` call whose outcome is unknown; `contractAddress` is the DAO it went to. */
export type SentVote = SentVoteScope & SentTransaction;

export interface CreatedVote {
  id: bigint;
  address: Encoded.ContractAddress;
}

export type SentVoteOutcome =
  | { state: 'pending' }
  /** `vote` is missing when the DAO's answer can't be read. */
  | { state: 'created'; vote?: CreatedVote }
  | { state: 'failed'; error: Error };

const storageKey = ({ networkId, account, saleAddress }: SentVoteScope) => (
  `dao:sent-vote:v1:${JSON.stringify([networkId, account, saleAddress])}`
);

export const isSentFrom = (sent: SentVote, scope: SentVoteScope) => (
  storageKey(sent) === storageKey(scope)
);

export function getSentVote(scope: SentVoteScope): SentVote | undefined {
  try {
    const sent = JSON.parse(localStorage.getItem(storageKey(scope)) ?? 'null');
    return typeof sent?.hash === 'string' && Number.isSafeInteger(sent.ttl) ? sent : undefined;
  } catch {
    return undefined;
  }
}

/** Throws when the browser can't store it. */
export function saveSentVote(sent: SentVote) {
  localStorage.setItem(storageKey(sent), JSON.stringify(sent));
}

export function forgetSentVote(sent: SentVote) {
  if (getSentVote(sent)?.hash === sent.hash) localStorage.removeItem(storageKey(sent));
}

function decodeReturnValue(receipt: TransactionReceipt, type: string | object) {
  try {
    return new ContractByteArrayEncoder().decodeWithType(
      receipt.returnValue as Encoded.ContractBytearray,
      new TypeResolver().resolveType(type),
    );
  } catch {
    return undefined;
  }
}

/** Looks a sent vote up. Never sends anything; a failed lookup leaves it pending. */
export async function checkSentVote(sent: SentVote, node: Node): Promise<SentVoteOutcome> {
  const seen = await observeTransaction(sent, node);
  switch (seen.state) {
    case 'confirmed': {
      const result = decodeReturnValue(seen.receipt, { tuple: ['int', 'contract_pubkey'] });
      return { state: 'created', vote: result && { id: result[0], address: result[1] } };
    }
    case 'reverted':
      return { state: 'failed', error: new Error(decodeReturnValue(seen.receipt, 'string')) };
    case 'expired':
      return { state: 'failed', error: new Error(VOTE_EXPIRED) };
    case 'superseded':
      return { state: 'failed', error: new Error(VOTE_REPLACED) };
    default:
      return seen;
  }
}
