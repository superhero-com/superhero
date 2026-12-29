import type { TFunction } from 'i18next';
import { SendOnceError } from '@/libs/sendOnce';
import { classifySocialGraphError } from '@/utils/socialGraph';
import { ScheduleError } from './schedule-api';
import { CalendarStorageError } from './store';

const KNOWN = [
  'offline', 'busy', 'unavailable', 'off', 'paused', 'time', 'text', 'refused', 'chain', 'expired', 'limit',
  'fee', 'state', 'missing', 'changed', 'busyTab', 'balance', 'signature',
];

/** What went wrong with a post that should go out by itself, in the user's words. */
export function explainSchedule(t: TFunction<'calendar'>, cause: unknown): string {
  if (cause instanceof CalendarStorageError) return t(`storage_${cause.code}`);
  if (cause instanceof SendOnceError) return t(cause.code === 'notSaved' ? 'storage_full' : 'autoError_busyTab');
  if (cause instanceof ScheduleError) {
    return t(`autoError_${KNOWN.includes(cause.code) ? cause.code : 'unavailable'}` as 'autoError_unavailable');
  }
  if (classifySocialGraphError(cause).kind === 'cancelled') return t('autoDeclined');
  return t('autoStopped', { message: cause instanceof Error ? cause.message : '' });
}
