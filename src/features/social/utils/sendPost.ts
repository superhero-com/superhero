import type { AeSdkBase, ContractMethodsBase } from '@aeternity/aepp-sdk';
import TIPPING_V3_ACI from 'tipping-contract/generated/Tipping_v3.aci.json';
import { CONFIG } from '@/config';
import { initializeContractTyped } from '@/libs/initializeContractTyped';
import { sendCallOnce } from '@/libs/sendOnce';

type TippingV3 = ContractMethodsBase & {
  post_without_tip: (content: string, media: string[], options: object) => Promise<unknown>;
};

/** Sends one Tipping post from the writer's wallet, and never a second one under `key`. */
export async function sendTippingPost<Details>(sdk: AeSdkBase, {
  key, author, content, media, details,
}: {
  key: string; author: string; content: string; media: string[]; details: Details;
}): Promise<void> {
  const contract = await initializeContractTyped<TippingV3>(sdk, {
    aci: TIPPING_V3_ACI,
    address: CONFIG.CONTRACT_V3_ADDRESS,
  });
  await sendCallOnce({
    key,
    details,
    node: sdk.api,
    networkId: CONFIG.NETWORK,
    account: author,
    contractAddress: CONFIG.CONTRACT_V3_ADDRESS,
    call: (options) => contract.post_without_tip(content, media, { ...options, confirm: false }),
  });
}
