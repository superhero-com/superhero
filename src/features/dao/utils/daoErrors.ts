import { AccountChangedError } from '@/utils/pinSigner';

/**
 * Contract abort codes from `DAO.aes` / `DAOVote.aes` that a voter can run into, mapped to
 * `dao.voting.errors.*`.
 */
const CONTRACT_ERRORS: Record<string, string> = {
  ADD_VOTE_TOKEN_HOLDER_MISSMATCH: 'notEnoughTokensToCreate',
  ADD_VOTE_DAO_DONATION_MISSMATCH: 'feeMismatch',
  DESCRIPTION_STRING_TOO_LONG: 'descriptionTooLong',
  VOTE_ALREADY_CLOSED: 'voteClosed',
  VOTER_ALREADY_VOTED: 'alreadyVoted',
  VOTER_NOT_VOTED: 'notVoted',
  VOTE_NOT_CLOSED: 'voteNotClosed',
  AMOUNT_ALREADY_WITHDRAWN: 'alreadyWithdrawn',
  VOTE_ALREADY_APPLIED: 'alreadyApplied',
  VOTE_RESULT_TIMEOUTED: 'applyWindowOver',
  GREATER_55_PERCENT_AGREEMENT_REQUIRED: 'notPassed',
  GREATER_10_PERCENT_STAKE_REQUIRED: 'notPassed',
  NO_VOTE_STAKE: 'notPassed',
  VOTE_NOT_YET_FINAL: 'voteNotClosed',
};

/** Raised by the app, not a contract: the link's vote contract is not the DAO's vote of that id. */
export const VOTE_NOT_LISTED = 'VOTE_NOT_LISTED';
/** Creating a Change DAO vote: the new contract can't take over the sale, or could not be asked. */
export const DAO_INCOMPATIBLE = 'DAO_INCOMPATIBLE';
export const DAO_CHECK_FAILED = 'DAO_CHECK_FAILED';
/** Creating a vote: another one from this account is still unconfirmed. */
export const VOTE_ALREADY_SENT = 'VOTE_ALREADY_SENT';
/** Creating a vote: its record could not be stored, so it was not sent. */
export const VOTE_NOT_SAVED = 'VOTE_NOT_SAVED';
/** Creating a vote: the node turned the transaction down. */
export const VOTE_REFUSED = 'VOTE_REFUSED';
/** Creating a vote: the transaction was not mined in time, and no longer can be. */
export const VOTE_EXPIRED = 'VOTE_EXPIRED';
/** Creating a vote: another transaction took its nonce. */
export const VOTE_REPLACED = 'VOTE_REPLACED';

const APP_ERRORS: Record<string, string> = {
  [VOTE_NOT_LISTED]: 'voting.errors.notListed',
  [VOTE_NOT_SAVED]: 'voting.errors.notSaved',
  [VOTE_REFUSED]: 'voting.errors.refused',
  [VOTE_EXPIRED]: 'voting.errors.expired',
  [VOTE_REPLACED]: 'voting.errors.replaced',
  [DAO_INCOMPATIBLE]: 'voting.create.errors.daoIncompatible',
  [DAO_CHECK_FAILED]: 'voting.create.errors.daoCheckFailed',
};

/** Returns an i18n key under the `dao` namespace for a failed DAO call. */
export function daoErrorKey(error: unknown): string {
  if (error instanceof AccountChangedError) return 'voting.errors.accountChanged';
  const raw = String((error as any)?.message ?? error ?? '');
  const lc = raw.toLowerCase();
  if (lc.includes('rejected by user') || lc.includes('user rejected')) {
    return 'voting.errors.rejected';
  }
  // Before the app's own codes: the node's reason for refusing a transaction can name it.
  if (lc.includes('insufficient') && lc.includes('balance')) return 'voting.errors.notEnoughAe';
  const raised = Object.keys(APP_ERRORS).find((c) => raw.includes(c));
  if (raised) return APP_ERRORS[raised];
  const code = Object.keys(CONTRACT_ERRORS).find((c) => raw.includes(c));
  if (code) return `voting.errors.${CONTRACT_ERRORS[code]}`;
  return 'voting.errors.generic';
}
