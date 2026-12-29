import { imageUrl } from '@/features/profile-images/api';
import {
  followSentCall, forgetSentCall, getSentCall, type SentCall, type SentCallOutcome,
} from '@/libs/sendOnce';
import type { TransactionReceipt } from '@/libs/sentTransaction';
import type { Node } from '@aeternity/aepp-sdk';
import { changeItem, CalendarStorageError, goesOutAlone } from './store';
import type { CalendarItem, StoredImage } from './types';

/** What the one transaction of an item is saved under until the chain settles it. */
export const sendKey = (id: string) => `calendar:${id}`;

/** Runs while no other tab does the same for this item, or not at all. */
export async function whileAlone<T>(id: string, run: () => Promise<T>): Promise<T | undefined> {
  if (!navigator.locks) throw new CalendarStorageError('unavailable');
  return navigator.locks.request(sendKey(id), { ifAvailable: true }, async (lock) => (
    lock ? run() : undefined
  ));
}

const canPublish = (item: CalendarItem) => (
  item.channels.superhero && !goesOutAlone(item)
  && (item.status === 'scheduled' || item.status === 'review')
);

/**
 * Publishes an item once, whichever tabs it is open in. `send` returns what changed when the
 * outcome is known, or nothing when a transaction was sent that `settle` has to follow. When it
 * throws, nothing was sent and the item can be published again.
 */
export async function publishOnce(
  id: string,
  send: (item: CalendarItem) => Promise<Partial<CalendarItem> | undefined>,
): Promise<void> {
  await whileAlone(id, async () => {
    let before: CalendarItem['status'] = 'scheduled';
    const item = await changeItem(id, (current) => {
      if (!canPublish(current)) return undefined;
      before = current.status;
      return { ...current, status: 'sending', failure: undefined };
    });
    if (!item) return;
    try {
      const result = await send(item);
      if (result) await changeItem(id, (current) => ({ ...current, ...result }));
    } catch (cause) {
      // Sent after all, here or in another tab: its outcome decides.
      if (getSentCall(sendKey(id))) return;
      await changeItem(id, (current) => (
        current.status === 'sending' ? { ...current, status: before } : undefined
      ));
      throw cause;
    }
  });
}

/** Frees an item whose tab was closed before it sent anything. */
export async function releaseInterrupted(id: string): Promise<void> {
  await whileAlone(id, async () => {
    // A settled call is only forgotten once the item says so, so this order can't miss one.
    if (getSentCall(sendKey(id))) return;
    await changeItem(id, (item) => (
      item.status === 'sending' ? { ...item, status: 'scheduled', failure: 'interrupted' } : undefined
    ));
  });
}

/** Follows the transaction of an item until the chain settles it. */
export async function settle<Details>(
  id: string,
  node: Node,
  pathOf: (sent: SentCall<Details>, receipt: TransactionReceipt) => string,
): Promise<{ sent: SentCall<Details>; outcome: SentCallOutcome } | undefined> {
  const sent = getSentCall<Details>(sendKey(id));
  if (!sent) return undefined;
  const outcome = await followSentCall(sent, node);
  if (outcome.state === 'confirmed') {
    const path = pathOf(sent, outcome.receipt);
    const saved = await changeItem(id, (item) => (item.status === 'sending' ? {
      ...item, status: 'published', path, publishedAt: Date.now(),
    } : undefined));
    forgetSentCall(sent);
    return saved && { sent, outcome };
  }
  const failure = outcome.state;
  await changeItem(id, (item) => (item.status === 'sending' ? {
    ...item, status: 'scheduled', failure,
  } : undefined));
  forgetSentCall(sent);
  return { sent, outcome };
}

const IMAGE_REFERENCE = /ipfs:superhero:images:bafy[a-z2-7]{55}/g;

/** The images an article's cover and text refer to, each once. */
export const articleImages = ({ body, cover }: { body: string; cover: string | null }) => (
  [...new Set([...(cover ? [cover] : []), ...(body.match(IMAGE_REFERENCE) ?? [])])]
);

/**
 * Copies the images of an article to this device. Their uploads are deleted a day later unless
 * an article uses them, so they are uploaded again when this one is published.
 */
export function keepArticleImages(article: { body: string; cover: string | null }) {
  return Promise.all(articleImages(article).map(async (reference): Promise<StoredImage> => {
    const url = imageUrl(reference, 'full');
    if (!url) throw new Error('Invalid image reference.');
    const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(30_000) });
    const type = response.headers.get('Content-Type')?.split(';')[0] ?? '';
    if (!response.ok || !type.startsWith('image/')) {
      throw new Error(`Image unavailable (${response.status}).`);
    }
    return { reference, type, data: await response.arrayBuffer() };
  }));
}

/** An article with the references its images got when they were uploaded again. */
export function withReferences<Text extends { body: string; cover: string | null }>(
  text: Text,
  references: Map<string, string>,
): Text {
  const renew = (reference: string) => references.get(reference) ?? reference;
  return {
    ...text,
    body: text.body.replace(IMAGE_REFERENCE, renew),
    cover: text.cover && renew(text.cover),
  };
}

/** Images as this device keeps them. */
export const toStored = (blobs: Blob[]): Promise<StoredImage[]> => (
  Promise.all(blobs.map(async (blob) => ({ type: blob.type, data: await blob.arrayBuffer() })))
);

export const toBlob = ({ data, type }: StoredImage) => new Blob([data], { type });

/** What X is opened with. An article or a reel is linked, a post is its own text. */
export function xText({ content, path }: CalendarItem, origin = window.location.origin): string {
  if (content.kind === 'post') return content.text;
  return `${content.title}\n${origin}${path ?? ''}`;
}

/** Only the user can say whether they pressed Post on X. */
export const markX = (id: string, x: 'opened' | 'posted') => changeItem(id, (item) => (
  item.channels.x && item.x !== 'posted' && (!item.channels.superhero || item.status === 'published')
    ? { ...item, x } : undefined
));
