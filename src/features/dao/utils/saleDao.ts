import type { AeSdkBase, Encoded } from '@aeternity/aepp-sdk';
import { initFallBack } from 'bctsl-sdk';

/**
 * The DAO that owns the sale now. A passed ChangeDAO vote moves the sale to a new DAO; the
 * backend's `dao_address` keeps the one the token was created with.
 */
export const saleDao = async (sdk: AeSdkBase, saleAddress: Encoded.ContractAddress) => (
  (await initFallBack(sdk, saleAddress)).checkAndGetDAO()
);
