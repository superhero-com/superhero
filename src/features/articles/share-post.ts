import type { ContractMethodsBase } from '@aeternity/aepp-sdk';
import TIPPING_V3_ACI from 'tipping-contract/generated/Tipping_v3.aci.json';
import { CONFIG } from '@/config';
import { initializeContractTyped } from '@/libs/initializeContractTyped';
import type { ArticleDocument } from './types';

type TippingV3 = ContractMethodsBase & {
  post_without_tip: (
    content: string,
    media: string[],
    options: { waitMined: true; confirm: false },
  ) => Promise<{
    decodedResult?: bigint | string;
    result?: { returnType: string };
    hash: string;
  }>;
};

/**
 * Sends the post that puts the article on chain, from the writer's wallet:
 * Tipping v3 `post_without_tip` with exactly the text and media the API returned
 * for the pinned document. Returns the post id (`<n>_v3`).
 */
export async function postArticle(
  sdk: unknown,
  document: Pick<ArticleDocument, 'content' | 'media'>,
): Promise<{ postId: string; hash: string }> {
  const contract = await initializeContractTyped<TippingV3>(sdk, {
    aci: TIPPING_V3_ACI,
    address: CONFIG.CONTRACT_V3_ADDRESS,
  });
  const { decodedResult, result, hash } = await contract.post_without_tip(
    document.content,
    document.media,
    { waitMined: true, confirm: false },
  );
  // The SDK only decodes the return value after fetching the mined call.
  if (result?.returnType !== 'ok' || !hash || !/^\d{1,20}$/.test(String(decodedResult))) {
    throw new Error('Could not verify the article post. Check your wallet before retrying.');
  }
  return { postId: `${decodedResult}_v3`, hash };
}
