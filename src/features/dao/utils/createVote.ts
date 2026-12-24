import {
  buildTxHash, Encoded, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import type { DAO, VoteMetadata } from 'bctsl-sdk';
import { nodeRejection, postTransactionOnce, withPostTransaction } from '@/libs/sentTransaction';
import { AccountChangedError } from '@/utils/pinSigner';
import { VOTE_ALREADY_SENT, VOTE_NOT_SAVED, VOTE_REFUSED } from './daoErrors';
import {
  forgetSentVote, getSentVote, saveSentVote, SentVote, SentVoteScope,
} from './sentVote';
import { DAO_VOTE_RULES } from './voteRules';

// About an hour: until then a transaction that never gets mined keeps the form locked.
const VOTE_TTL_BLOCKS = 20;
const BROADCAST_TIMEOUT_MS = 15_000;

function describeSent(
  rawTx: Encoded.Transaction,
  scope: SentVoteScope,
  daoAddress: Encoded.ContractAddress,
): SentVote {
  const call = unpackTx(rawTx, Tag.SignedTx).encodedTx;
  if (call.tag !== Tag.ContractCallTx || call.contractId !== daoAddress || call.ttl < 1) {
    throw new Error('The signed transaction does not match the vote.');
  }
  // `requireSameSender` refuses this first; here it keeps the vote off another account's record.
  if (call.callerId !== scope.account) throw new AccountChangedError();
  return {
    ...scope,
    contractAddress: daoAddress,
    hash: buildTxHash(rawTx),
    nonce: call.nonce,
    ttl: call.ttl,
  };
}

function ensureNoneSent(scope: SentVoteScope) {
  if (getSentVote(scope)) throw new Error(VOTE_ALREADY_SENT);
}

/**
 * Signs the paid `add_vote` call and sends it once. Throws only when nothing was paid. Otherwise
 * the vote is saved under `scope`, even if the node's answer was lost, and `checkSentVote` finds
 * out what became of it.
 */
export async function sendVote(
  dao: DAO,
  scope: SentVoteScope,
  metadata: VoteMetadata,
): Promise<void> {
  ensureNoneSent(scope);
  const node = dao.aeSdk.api;
  let sent: SentVote | undefined;
  const savingNode = withPostTransaction(node, (body, options) => {
    const signed = describeSent(body.tx as Encoded.Transaction, scope, dao.address);
    // Again, in one go with saving: another tab can have sent one while this one was signed.
    ensureNoneSent(scope);
    try {
      saveSentVote(signed);
    } catch (cause) {
      throw new Error(VOTE_NOT_SAVED, { cause });
    }
    sent = signed;
    return postTransactionOnce(node, body, options, AbortSignal.timeout(BROADCAST_TIMEOUT_MS));
  });
  try {
    await dao.contract.add_vote(metadata, {
      amount: DAO_VOTE_RULES.createFeeAettos,
      waitMined: false,
      ttl: VOTE_TTL_BLOCKS,
      absoluteTtl: false,
      onNode: savingNode,
    });
  } catch (error) {
    if (!sent) throw error;
    const reason = nodeRejection(error);
    if (reason === undefined) return;
    forgetSentVote(sent);
    throw new Error(`${VOTE_REFUSED}: ${reason}`, { cause: error });
  }
}
