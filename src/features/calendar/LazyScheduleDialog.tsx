import { lazy, Suspense } from 'react';
import { loadRouteCopy } from '@/i18n';
import type { ScheduleDialogProps } from './ScheduleDialog';

const ScheduleDialog = lazy(() => Promise.all([import('./ScheduleDialog'), loadRouteCopy('calendar')])
  .then(([m]) => ({ default: m.ScheduleDialog })));

/** For the pages that write content: they load the dialog once someone schedules. */
export const LazyScheduleDialog = (props: ScheduleDialogProps) => (
  <Suspense fallback={null}>
    <ScheduleDialog {...props} />
  </Suspense>
);
