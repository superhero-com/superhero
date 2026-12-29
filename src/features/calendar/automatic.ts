import {
  buildTxAsync, buildTxHash, encode, Encoding, Tag, unpackTx, type Encoded, type Node,
} from '@aeternity/aepp-sdk';
import { CONFIG } from '@/config';
import { serializeMentions } from '@/features/social/utils/mentions';
import {
  forgetSentCall, getSentCall, postSigned, saveSentCall, SendOnceError, type SentCall,
} from '@/libs/sendOnce';
import { decodeReturnValue } from '@/libs/sentTransaction';
import { AccountChangedError } from '@/utils/pinSigner';
import { whileAlone } from './publish';
import {
  approvePost, cancelPost, changePostText, changePostTime, readPost, ScheduleError,
  type Quote, type ScheduleAccess, type ServerPost,
} from './schedule-api';
import {
  addItem, changeItem, deleteItem, getItem, goesOutAlone, listItems,
} from './store';
import type { CalendarItem, PostContent, StoredImage } from './types';

// About an hour, like every other transaction that is sent once. The server takes up to two.
const PAYMENT_TTL_BLOCKS = 20;

type PaymentDetails = { tx: Encoded.Transaction; signature: string };

/** What the payment of an item is saved under until the server has it. */
export const paymentKey = (id: string) => `calendar-payment:${id}`;

/** The text of a post exactly as it is signed and published. */
export const postTitle = ({ text, mentions }: PostContent) => (
  serializeMentions(text, mentions).trim()
);

/** The payment for one scheduled post. It names the post, so it can't pay for another one. */
export async function buildPayment(quote: Quote, node: Node) {
  const tx = await buildTxAsync({
    tag: Tag.SpendTx,
    senderId: quote.author as Encoded.AccountAddress,
    recipientId: quote.recipient as Encoded.AccountAddress,
    amount: quote.amount,
    payload: encode(new TextEncoder().encode(quote.payload), Encoding.Bytearray),
    ttl: PAYMENT_TTL_BLOCKS,
    absoluteTtl: false,
    onNode: node,
  });
  return { tx, fee: unpackTx(tx, Tag.SpendTx).fee };
}

/** What the wallet signed, if it is the payment it was asked for. */
function readPayment(tx: Encoded.Transaction, quote: Quote) {
  const signed = unpackTx(tx, Tag.SignedTx).encodedTx;
  if (signed.tag !== Tag.SpendTx || signed.recipientId !== quote.recipient
    || signed.amount !== quote.amount || signed.ttl < 1
    || signed.payload !== encode(new TextEncoder().encode(quote.payload), Encoding.Bytearray)) {
    throw new Error('The signed payment does not match the request.');
  }
  if (signed.senderId !== quote.author) throw new AccountChangedError();
  return { nonce: signed.nonce, ttl: signed.ttl, hash: buildTxHash(tx) };
}

/** Without a token the post was scheduled on another device, and the wallet has to sign in. */
const accessOf = (item: CalendarItem, session?: string): ScheduleAccess => {
  if (item.auto?.token) return { token: item.auto.token };
  if (session) return { session };
  throw new ScheduleError('signIn');
};

/** Brings an item in line with what the server says about its post. */
async function applyPost(id: string, post: ServerPost, extra: Partial<CalendarItem> = {}) {
  if (post.state === 'cancelled') {
    await changeItem(id, (item) => (item.auto?.id === post.id
      ? { ...item, auto: { ...item.auto, state: 'cancelled' } } : undefined));
    await deleteItem(id);
    return undefined;
  }
  return changeItem(id, (item) => {
    if (item.auto?.id !== post.id || item.content.kind !== 'post' || post.state === 'quoted') return undefined;
    const content = extra.content ?? item.content;
    const sameText = content.kind === 'post' && postTitle(content) === post.title;
    return {
      ...item,
      ...extra,
      at: post.publishAt,
      // Changed on another device.
      content: sameText ? content : { ...item.content, text: post.title, mentions: [] },
      auto: {
        ...item.auto,
        state: post.state,
        failure: post.failure ?? undefined,
        amount: post.amount,
        media: post.media,
        publishHash: post.publishHash ?? undefined,
      },
    };
  });
}

const dropApproval = (id: string) => changeItem(id, (item) => (
  item.auto?.state === 'approving' ? { ...item, auto: undefined, failure: 'approval' } : undefined
));

/** Gives the server the signed payment before it is sent, so the server can always finish it. */
async function handOver(id: string, node: Node): Promise<void> {
  const item = await getItem(id);
  const sent = getSentCall<PaymentDetails>(paymentKey(id));
  if (item?.auto?.state !== 'approving') { if (sent) forgetSentCall(sent); return; }
  if (!sent) {
    // The server may have it all the same: its answer was lost, and then what was saved here.
    const known = await readPost(item.auto.id, accessOf(item)).catch((cause) => {
      if (cause instanceof ScheduleError && cause.status === 404) return undefined;
      throw cause;
    });
    if (known && known.state !== 'quoted') await applyPost(id, known);
    else await dropApproval(id);
    return;
  }
  const { tx, signature } = sent.details;
  let post: ServerPost;
  try {
    post = await approvePost(item.auto.id, accessOf(item), { signature, payment: tx });
  } catch (cause) {
    // Refused means the payment was never sent and never will be. Anything else stays open.
    if (cause instanceof ScheduleError && cause.refused) {
      await dropApproval(id);
      forgetSentCall(sent);
    }
    throw cause;
  }
  await applyPost(id, post);
  forgetSentCall(sent);
  // The server sends it as well when this does not arrive.
  await postSigned(node, tx).catch(() => {});
}

/**
 * Signs and pays for one post, once, whichever tabs it is open in. `sign` returns the signature of
 * the post and the signed payment, and nothing is sent when it throws. False when another tab is
 * busy with this item.
 */
export async function approveOnce(id: string, {
  quote, node, sign,
}: {
  quote: Quote;
  node: Node;
  sign: () => Promise<{ signature: string; payment: Encoded.Transaction }>;
}): Promise<boolean> {
  const done = await whileAlone(id, async () => {
    const matches = (item: CalendarItem | undefined) => item?.status === 'scheduled'
      && item.owner === quote.author && item.at === quote.publishAt && !goesOutAlone(item)
      && item.content.kind === 'post' && postTitle(item.content) === quote.title;
    if (!matches(await getItem(id))) throw new ScheduleError('changed');
    if (getSentCall(paymentKey(id))) throw new SendOnceError('alreadySent');
    const { signature, payment } = await sign();
    const read = readPayment(payment, quote);
    const saved = await changeItem(id, (item) => (matches(item) ? {
      ...item,
      failure: undefined,
      auto: {
        id: quote.id, token: quote.token, amount: quote.amount, media: quote.media, state: 'approving',
      },
    } : undefined));
    if (!saved) throw new ScheduleError('changed');
    const sent: SentCall<PaymentDetails> = {
      ...read,
      key: paymentKey(id),
      details: { tx: payment, signature },
      networkId: CONFIG.NETWORK,
      account: quote.author,
      contractAddress: quote.recipient,
    };
    try {
      saveSentCall(sent);
    } catch (cause) {
      await dropApproval(id);
      throw new SendOnceError('notSaved', { cause });
    }
    await handOver(id, node);
    return true;
  });
  return done ?? false;
}

/** Asks the server about a post that goes out by itself, and the chain where it ended up. */
export const refreshPost = (id: string, node: Node, token?: string) => whileAlone(id, async () => {
  const item = await getItem(id);
  if (!item?.auto || !goesOutAlone(item)) return;
  // Its tab was closed, or it got no answer.
  if (item.auto.state === 'approving') { await handOver(id, node); return; }
  const post = await readPost(item.auto.id, accessOf(item, token));
  if (post.state !== 'published') { await applyPost(id, post); return; }
  const { callInfo } = await node.getTransactionInfoByHash(post.publishHash!);
  const postId = callInfo && decodeReturnValue(callInfo, 'int');
  await applyPost(id, post, {
    status: 'published',
    path: postId === undefined ? undefined : `/post/${String(postId)}_v3`,
    publishedAt: Date.now(),
  });
});

const alone = async <T>(id: string, run: (item: CalendarItem) => Promise<T>) => {
  const done = await whileAlone(id, async () => {
    const item = await getItem(id);
    if (!item?.auto || !goesOutAlone(item)) throw new ScheduleError('state', 409);
    await run(item);
    return true;
  });
  if (!done) throw new ScheduleError('busyTab');
};

/** Cancels a post on the server first, so it is only gone here when it can't go out any more. */
export const cancelAutomatic = (id: string, session?: string) => alone(id, async (item) => {
  await applyPost(id, await cancelPost(item.auto!.id, accessOf(item, session)));
  const sent = getSentCall(paymentKey(id));
  if (sent) forgetSentCall(sent);
});

export const moveAutomatic = (id: string, at: number, token?: string) => alone(id, async (item) => {
  await applyPost(id, await changePostTime(item.auto!.id, accessOf(item, token), at));
});

/** Replaces the text and images. The fee that was paid stays with the post. */
export const rewriteAutomatic = (id: string, {
  content, media, signature, images,
}: {
  content: PostContent; media: string[]; signature: string; images?: StoredImage[];
}, session?: string) => alone(id, async (item) => {
  const post = await changePostText(item.auto!.id, accessOf(item, session), {
    title: postTitle(content), media, signature,
  });
  await applyPost(id, post, { content });
  if (images) await changeItem(id, (current) => ({ ...current }), images);
});

/** Adds the posts this wallet scheduled on other devices, and updates the ones already here. */
export async function addPostsFromServer(owner: string, posts: ServerPost[]): Promise<void> {
  const known = new Map((await listItems(owner)).flatMap((item) => (
    item.auto ? [[item.auto.id, item.id] as const] : []
  )));
  const waiting = posts.filter(({ author, state }) => (
    author === owner && ['awaiting_payment', 'scheduled', 'publishing'].includes(state)
  ));
  await Promise.all(waiting.map(async (post) => {
    const id = known.get(post.id);
    if (id) { await applyPost(id, post); return; }
    await addItem(owner, {
      at: post.publishAt,
      content: { kind: 'post', text: post.title, mentions: [] },
      channels: { superhero: true, x: false },
      auto: {
        id: post.id,
        amount: post.amount,
        media: post.media,
        state: post.state as 'scheduled',
        failure: post.failure ?? undefined,
      },
    });
  }));
}
