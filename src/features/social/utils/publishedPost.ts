import type { QueryClient } from '@tanstack/react-query';
import { PostsService } from '@/api/generated';
import { insertPostIntoFeeds, trackPublishedPost } from './pendingPosts';

/** Shows a post that was just published in the feeds, before the backend has indexed it. */
export async function showPublishedPost(queryClient: QueryClient, {
  id, content, media, author, hash, result, topic, topics,
}: {
  id: string;
  content: string;
  media: string[];
  author: string;
  hash?: string;
  /** What the contract returned, for when the transaction hash is not known. */
  result?: string;
  topic: string | null;
  topics: string[];
}) {
  // Built here so the post shows at once; the backend indexes it later.
  const optimisticPost: any = {
    id,
    content,
    sender_address: author,
    media,
    total_comments: 0,
    created_at: new Date().toISOString(),
    tx_hash: hash ?? result,
    type: 'post_without_tip',
    topics,
  };

  let created: any = optimisticPost;
  try {
    // The backend's copy, if it already has it.
    created = await PostsService.getById({ id });
  } catch {
    // Not indexed yet (404): keep the one built here, and keep it
    // across reloads until the backend has it. The pending-transactions
    // store refreshes the feeds then.
    if (hash) {
      trackPublishedPost({
        account: author, txHash: hash, post: optimisticPost, topic,
      });
    }
  }

  insertPostIntoFeeds(queryClient, created, topic);
}
