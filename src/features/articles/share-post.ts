import type { ContractMethodsBase } from '@aeternity/aepp-sdk';
import TIPPING_V3_ACI from 'tipping-contract/generated/Tipping_v3.aci.json';
import { CONFIG } from '@/config';
import { initializeContractTyped } from '@/libs/initializeContractTyped';
import { ARTICLES_DEMO } from './config';
import { articlePath } from './article-link';

type TippingV3 = ContractMethodsBase & {
  post_without_tip: (
    content: string,
    media: string[],
  ) => Promise<{ decodedResult: string; hash?: string }>;
};

/** The post that announces an article: its title and link, shown in the feed as an article card. */
export function articleShareText(
  title: string,
  id: string,
  origin = window.location.origin,
): string {
  return `${title.trim()}\n\n${origin}${articlePath(id)}`;
}

/** Creates the sharing post from the writer's wallet. Returns the post id (`<n>_v3`). */
export async function shareArticlePost(
  sdk: unknown,
  text: string,
): Promise<{ postId: string; hash?: string }> {
  if (ARTICLES_DEMO) {
    const { DEMO_UPLOAD_STEP_MS } = await import('./demo/fixtures');
    await new Promise((resolve) => { setTimeout(resolve, DEMO_UPLOAD_STEP_MS); });
    return { postId: `demo-${Date.now()}_v3` };
  }
  const contract = await initializeContractTyped<TippingV3>(sdk, {

    aci: TIPPING_V3_ACI as any,
    address: CONFIG.CONTRACT_V3_ADDRESS,
  });
  const { decodedResult, hash } = await contract.post_without_tip(text, []);
  return { postId: `${String(decodedResult).replace(/_v3$/, '')}_v3`, hash };
}
