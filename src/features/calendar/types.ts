import type { AppliedMention } from '@/features/social/utils/mentions';

export type CalendarKind = 'post' | 'article' | 'reel';

/** The bytes of an image, kept here because the API deletes uploads no post uses. */
export type StoredImage = {
  /** The reference an article's cover or text has for it. */
  reference?: string;
  type: string;
  data: ArrayBuffer;
};

export type PostContent = { kind: 'post'; text: string; mentions: AppliedMention[]; topic?: string };
export type ArticleContent = {
  kind: 'article'; title: string; body: string; cover: string | null; language: string | null;
};
export type ReelContent = { kind: 'reel'; shortId: string; title: string };
export type CalendarContent = PostContent | ArticleContent | ReelContent;

export type CalendarChannels = { superhero: boolean; x: boolean };

/**
 * Why the last try did not publish. All of them leave the item safe to publish again.
 * `approval`: its payment was signed but never sent, so it does not go out by itself.
 */
export type CalendarFailure = 'reverted' | 'expired' | 'superseded' | 'interrupted' | 'approval';

/** A post its author signed and paid for ahead, which the server publishes at its time. */
export type AutomaticPost = {
  /** Its id on the server. */
  id: string;
  /** Manages it on the server. Missing when it was scheduled on another device. */
  token?: string;
  /** What was paid for publishing it, in aettos. */
  amount: string;
  /** The references of its images, which the signature covers. */
  media: string[];
  /** `approving`: signed and paid for in this browser, not yet confirmed by the server. */
  state: 'approving' | 'awaiting_payment' | 'scheduled' | 'publishing' | 'published'
    | 'missed' | 'failed' | 'payment_failed' | 'cancelled';
  failure?: string;
  publishHash?: string;
};

export type CalendarItem = {
  id: string;
  owner: string;
  /** When it is planned for, in ms since the epoch. */
  at: number;
  createdAt: number;
  content: CalendarContent;
  channels: CalendarChannels;
  imageCount: number;
  /**
   * `sending` holds the item for one tab from the tap until the outcome is known.
   * `review` is a reel that Superhero accepted and checks before it goes live.
   */
  status: 'scheduled' | 'sending' | 'review' | 'published';
  failure?: CalendarFailure;
  auto?: AutomaticPost;
  /** Where it is on Superhero, as a path in this app. */
  path?: string;
  /** Superhero can't see what happens on X: `posted` is only ever set by the user. */
  x?: 'opened' | 'posted';
  publishedAt?: number;
  /** The due time a browser notification was shown for. */
  notifiedFor?: number;
  /** The due time whose notice the user closed. */
  dismissedFor?: number;
};

export type NewCalendarItem = Pick<CalendarItem, 'at' | 'content' | 'channels' | 'auto'>;
