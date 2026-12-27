import {
  type AeSdkBase, Contract, type Encoded, Tag,
} from '@aeternity/aepp-sdk';

import factoryAci from 'bctsl-contracts/generated/CommunityFactory.aci.json';

export const launchMetadata = () => new Map(Object.entries({
  collection: 'word', description: '', website: '', twitter: '',
}));

/** Simulate the same call as createCommunity. Never attach a signer or broadcast. */
export async function estimateLaunchFee(
  sdk: AeSdkBase,
  address: Encoded.ContractAddress,
  collection: string,
  name: string,
  tokenUnits: bigint,
  sendUnits: bigint,
): Promise<bigint> {
  const { onNode } = sdk.getContext();
  const factory = await Contract.initialize({
    onNode, address, aci: factoryAci as Parameters<typeof Contract.initialize>[0]['aci'],
  });
  const { tx, result } = await factory.$call('create_community', [
    collection, name, tokenUnits.toString(), false, launchMetadata(),
  ], { callStatic: true, amount: sendUnits.toString() });
  if (tx.tag !== Tag.ContractCallTx || result?.returnType !== 'ok' || !(result.gasUsed > 0)) {
    throw new Error('Launch simulation unavailable');
  }
  // The gas limit includes unused headroom. Only the executed gas is charged.
  return BigInt(tx.fee) + BigInt(result.gasUsed) * BigInt(tx.gasPrice);
}
