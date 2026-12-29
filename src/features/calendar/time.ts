import { goesOutAlone } from './store';
import type { CalendarItem } from './types';

export const LATE_AFTER_MS = 15 * 60_000;
export const MISSED_AFTER_MS = 24 * 60 * 60_000;

/** `paying` waits for its payment to be confirmed, `automatic` goes out by itself. */
export type Phase =
  | 'scheduled' | 'paying' | 'automatic' | 'ready' | 'missed' | 'sending' | 'review' | 'opened'
  | 'published';

/** What an item is at `now`. A missed one can still be published by hand. */
export function phaseOf(item: CalendarItem, now: number): Phase {
  if (item.status !== 'scheduled') return item.status;
  if (goesOutAlone(item)) {
    if (item.auto?.state === 'publishing') return 'sending';
    return item.auto?.state === 'scheduled' ? 'automatic' : 'paying';
  }
  if (!item.channels.superhero && item.x) return item.x === 'posted' ? 'published' : 'opened';
  if (item.at > now) return 'scheduled';
  return now - item.at > MISSED_AFTER_MS ? 'missed' : 'ready';
}

export const isWaiting = (phase: Phase) => ['scheduled', 'ready', 'missed'].includes(phase);

export const isLate = (item: CalendarItem, now: number) => (
  phaseOf(item, now) === 'ready' && now - item.at > LATE_AFTER_MS
);

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM-DD` of a moment, in the user's own time zone. */
export function dayKey(value: number | Date): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `HH:MM` of a moment, in the user's own time zone. */
export function timeKey(value: number | Date): string {
  const date = new Date(value);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Midday of a `YYYY-MM-DD`, or undefined. Midday exists on every day, midnight does not. */
export function dayFromKey(key: string | null | undefined): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? '');
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return dayKey(date) === key ? date : undefined;
}

/**
 * The moment a date and time field name, in the user's own time zone. Undefined for a time that
 * the clocks skip that day, so that nothing is planned for another time than the one shown.
 */
export function momentFrom(day: string, time: string): number | undefined {
  const date = dayFromKey(day);
  const match = /^(\d{2}):(\d{2})/.exec(time);
  if (!date || !match) return undefined;
  date.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return dayKey(date) === day && timeKey(date) === `${match[1]}:${match[2]}`
    ? date.getTime() : undefined;
}

/** A first suggestion: the next full hour, or 9:00 on a later day. */
export function suggestedMoment(now: number, day?: string): number {
  const chosen = dayFromKey(day);
  if (chosen && dayKey(chosen) > dayKey(now)) return chosen.setHours(9, 0, 0, 0);
  const next = new Date(now + 60 * 60_000);
  return next.setMinutes(0, 0, 0);
}

type WeekInfo = { firstDay: number };
type LocaleWithWeek = Intl.Locale & { getWeekInfo?: () => WeekInfo; weekInfo?: WeekInfo };

/** First day of the week for a locale, as `Date.getDay()` counts. The region decides it. */
export function firstWeekday(language: string, browserLanguage?: string): number {
  try {
    const sameLanguage = browserLanguage?.split('-')[0] === language.split('-')[0];
    const locale = new Intl.Locale(sameLanguage ? browserLanguage! : language) as LocaleWithWeek;
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    if (info) return info.firstDay % 7;
  } catch { /* An unknown language tag starts on Monday. */ }
  return { en: 0, ar: 6 }[language.split('-')[0]] ?? 1;
}

/** The days a month grid shows: whole weeks, with the days around the month. */
export function monthDays(month: Date, weekStart: number): Date[] {
  const year = month.getFullYear();
  const index = month.getMonth();
  const lead = (new Date(year, index, 1, 12).getDay() - weekStart + 7) % 7;
  const length = new Date(year, index + 1, 0, 12).getDate();
  const cells = Math.ceil((lead + length) / 7) * 7;
  return Array.from({ length: cells }, (_, cell) => new Date(year, index, 1 - lead + cell, 12));
}

export const addMonths = (month: Date, count: number) => (
  new Date(month.getFullYear(), month.getMonth() + count, 1, 12)
);
