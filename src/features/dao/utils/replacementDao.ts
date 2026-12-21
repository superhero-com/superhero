import { ContractError, Encoded } from '@aeternity/aepp-sdk';
import {
  DAO, initDAO, VOTE_TYPE, VoteMetadata,
} from 'bctsl-sdk';
import { DAO_CHECK_FAILED, DAO_INCOMPATIBLE } from './daoErrors';

const asAccount = (contract: string) => contract.replace(/^ct_/, 'ak_') as Encoded.AccountAddress;
const asContract = (account: string) => account.replace(/^ak_/, 'ct_') as Encoded.ContractAddress;

// What the sale passes when it probes a new DAO (`verify_dao`): no buyer, no price.
const NO_BUYER = 'ak_11111111111111111111111111111111273Yts';

/**
 * Whether a passed vote in `current` could hand the sale to this contract: the checks
 * `apply_vote_subject` and the sale's `set_beneficiary` abort on. Without them the fee is paid
 * for a vote that can't be applied. Rejects when the node could not be asked.
 */
export async function canReplaceDao(
  current: DAO,
  saleAddress: Encoded.ContractAddress,
  newDao: Encoded.ContractAddress,
): Promise<boolean> {
  const sdk = current.aeSdk;
  const { decodedResult: management } = await current.contract.get_community_management();
  try {
    const { contract } = await initDAO(sdk, newDao);
    const [account, isDao, newManagement] = await Promise.all([
      // The treasury is moved with a plain transfer, which a contract can refuse.
      sdk.api.getAccountByPubkey(asAccount(newDao)),
      contract.is_dao(),
      contract.get_community_management(),
      contract.record_sale_transaction(NO_BUYER, 0, {
        callStatic: true, onAccount: { address: asAccount(saleAddress) },
      }),
    ]);
    return account.payable !== false
      && isDao.decodedResult === true
      && newManagement.decodedResult === management;
  } catch (error) {
    // The chain did answer: no such contract, or one without these entrypoints.
    if (error instanceof ContractError
      || (error as { statusCode?: number })?.statusCode === 404) return false;
    throw error;
  }
}

/**
 * Throws unless the vote can be applied as far as a replacement DAO goes. The review's answer can
 * be old by the time the fee is paid, or be about a DAO that no longer owns the sale.
 */
export async function ensureReplacement(
  current: DAO,
  saleAddress: Encoded.ContractAddress,
  { subject }: VoteMetadata,
) {
  if (!(VOTE_TYPE.ChangeDAO in subject)) return;
  const [newDao] = subject[VOTE_TYPE.ChangeDAO];
  const compatible = await canReplaceDao(current, saleAddress, asContract(newDao))
    .catch((cause) => { throw new Error(DAO_CHECK_FAILED, { cause }); });
  if (!compatible) throw new Error(DAO_INCOMPATIBLE);
}
