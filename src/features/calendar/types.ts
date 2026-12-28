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

/** Why the last try did not publish. All of them leave the item safe to publish again. */
export type CalendarFailure = 'reverted' | 'expired' | 'superseded' | 'interrupted';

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

export type NewCalendarItem = Pick<CalendarItem, 'at' | 'content' | 'channels'>;
