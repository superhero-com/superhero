import { hash } from '@aeternity/aepp-sdk';

/**
 * What an author signs so that another account can publish a post for them, as the contract's
 * `post_without_tip_sig` computes it. It joins the text and the media without a separator.
 */
export const postDigest = (content: string, media: string[]): Uint8Array => (
  hash(content + media.join(''))
);

/** The wallet answered with something the contract would not accept as this post's signature. */
export class PostSignatureError extends Error {
  constructor() {
    super('The wallet did not sign this post.');
    this.name = 'PostSignatureError';
  }
}
