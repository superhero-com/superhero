import type { AeSdkBase } from '@aeternity/aepp-sdk';
import type { ImageSession } from '@/features/profile-images/api';
import { AccountChangedError, pinSigner } from '@/utils/pinSigner';
import { pinArticleDocument } from './api';
import type { DraftText } from './drafts';
import { sendArticle, type SentArticle } from './share-post';

/**
 * Publish: the document (Markdown + images) is pinned on IPFS by the API, then the
 * writer's wallet signs one Tipping post that carries its reference. An edit is a
 * new version: the same steps with `supersedes` set to the article id.
 */
export async function publishArticle({
  sdk, author, isActiveAccount, authenticate, text, language, edited, key, onSharing,
}: {
  sdk: AeSdkBase;
  author: string;
  isActiveAccount: (address: string) => boolean;
  authenticate: () => Promise<ImageSession>;
  text: DraftText;
  language: string | null;
  edited?: SentArticle['edited'];
  /** What the post is sent once under, when that is not its article. */
  key?: string;
  onSharing?: () => void;
}): Promise<void> {
  const session = await authenticate();
  if (session.address !== author) throw new AccountChangedError();
  // Before the document is pinned, which it should not be without the writer's wallet to sign
  // its post. The post is then signed by this account or not at all.
  const signer = pinSigner(sdk, author, isActiveAccount);
  const { reference, content, media } = await pinArticleDocument({
    title: text.title.trim(),
    body: text.body,
    cover: text.cover,
    language,
    supersedes: edited?.id ?? null,
  }, session.token);
  onSharing?.();
  await sendArticle(signer, author, {
    ...text,
    document: { reference, content, media },
    language,
    edited,
    sentAt: new Date().toISOString(),
  }, key);
}
