import {
  afterEach, describe, expect, it,
} from 'vitest';
import {
  dayFromKey, dayKey, firstWeekday, isLate, momentFrom, monthDays, phaseOf, suggestedMoment,
  timeKey,
} from '../time';
import type { CalendarItem } from '../types';

const zone = process.env.TZ;
const inZone = (name: string) => { process.env.TZ = name; };
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const item = (at: number, more: Partial<CalendarItem> = {}): CalendarItem => ({
  id: 'one',
  owner: 'ak_one',
  at,
  createdAt: 0,
  content: { kind: 'post', text: 'Hello', mentions: [] },
  channels: { superhero: true, x: false },
  imageCount: 0,
  status: 'scheduled',
  ...more,
});

describe('phases', () => {
  const at = Date.UTC(2027, 0, 5, 9);
  it('turns ready at its time, late after a while and missed after a day', () => {
    expect(phaseOf(item(at), at - 1)).toBe('scheduled');
    expect(phaseOf(item(at), at)).toBe('ready');
    expect(isLate(item(at), at + 5 * MINUTE)).toBe(false);
    expect(isLate(item(at), at + HOUR)).toBe(true);
    expect(phaseOf(item(at), at + 24 * HOUR)).toBe('ready');
    expect(phaseOf(item(at), at + 24 * HOUR + 1)).toBe('missed');
  });

  it('keeps what is being published or is published out of the due ones', () => {
    expect(phaseOf(item(at, { status: 'sending' }), at + 48 * HOUR)).toBe('sending');
    expect(phaseOf(item(at, { status: 'published' }), at + 48 * HOUR)).toBe('published');
  });

  it.each([
    ['approving', 'paying'], ['awaiting_payment', 'paying'], ['scheduled', 'automatic'],
    ['publishing', 'sending'], ['missed', 'ready'], ['payment_failed', 'ready'],
  ] as const)('shows a post the server has as %s as %s', (state, phase) => {
    const auto = {
      id: 'a', amount: '1', media: [], state,
    };
    expect(phaseOf(item(at, { auto }), at)).toBe(phase);
  });

  it('only calls a post for X published once the user said so', () => {
    const channels = { superhero: false, x: true };
    expect(phaseOf(item(at, { channels, x: 'opened' }), at)).toBe('opened');
    expect(phaseOf(item(at, { channels, x: 'posted' }), at)).toBe('published');
  });
});

describe('moments in the time zone of the user', () => {
  it('means the same clock time before and after the clocks change', () => {
    inZone('Europe/Vienna');
    const before = momentFrom('2027-03-27', '09:00')!;
    const after = momentFrom('2027-03-28', '09:00')!;
    expect(after - before).toBe(23 * HOUR);
    expect([dayKey(after), timeKey(after)]).toEqual(['2027-03-28', '09:00']);
  });

  it('refuses a time that the clocks skip', () => {
    inZone('Europe/Vienna');
    expect(momentFrom('2027-03-28', '02:30')).toBeUndefined();
    expect(momentFrom('2027-03-28', '03:00')).toBeDefined();
    expect(momentFrom('2027-10-31', '02:30')).toBeDefined();
  });

  it('shows one moment on the day it has where the user is', () => {
    const at = Date.UTC(2027, 0, 5, 23, 30);
    inZone('America/New_York');
    expect([dayKey(at), timeKey(at)]).toEqual(['2027-01-05', '18:30']);
    inZone('Asia/Tokyo');
    expect([dayKey(at), timeKey(at)]).toEqual(['2027-01-06', '08:30']);
  });

  it('refuses days and times that do not exist', () => {
    expect(dayFromKey('2027-02-30')).toBeUndefined();
    expect(dayFromKey('soon')).toBeUndefined();
    expect(momentFrom('2027-02-28', '25:00')).toBeUndefined();
    expect(momentFrom('', '09:00')).toBeUndefined();
  });

  it('suggests the next hour today and nine on a later day', () => {
    const now = new Date(2027, 0, 5, 14, 20).getTime();
    expect(timeKey(suggestedMoment(now))).toBe('15:00');
    expect(timeKey(suggestedMoment(now, '2027-01-05'))).toBe('15:00');
    expect(suggestedMoment(now, '2027-01-09')).toBe(new Date(2027, 0, 9, 9).getTime());
  });
});

describe('the month grid', () => {
  it('starts weeks where the language does', () => {
    expect(firstWeekday('ru')).toBe(1);
    expect(firstWeekday('en', 'en-GB')).toBe(1);
    expect(firstWeekday('en', 'en-US')).toBe(0);
  });

  it.each([
    ['Europe/Vienna', 2027, 2], ['America/Sao_Paulo', 2018, 10], ['Asia/Beirut', 2027, 2],
  ])('has every day of the month once in %s', (name, year, month) => {
    inZone(name);
    const days = monthDays(new Date(year, month, 1, 12), 1).map(dayKey);
    expect(days.length % 7).toBe(0);
    expect(new Set(days).size).toBe(days.length);
    const length = new Date(year, month + 1, 0).getDate();
    expect(days.filter((key) => Number(key.slice(5, 7)) === month + 1)).toHaveLength(length);
  });
});
