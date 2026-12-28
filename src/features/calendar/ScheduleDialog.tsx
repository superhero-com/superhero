import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import {
  ChannelFields, readPlan, TimeFields, type Plan,
} from './PlanFields';
import { CalendarStorageError } from './store';
import { dayKey, suggestedMoment, timeKey } from './time';
import type { CalendarChannels, CalendarKind } from './types';
import { useMomentLabel } from './useMomentLabel';
import { useXAccount } from './useXAccount';
import './calendar.css';

export type ScheduleDialogProps = {
  owner: string;
  kind: CalendarKind;
  /** The day the calendar was left on to write this. */
  day?: string;
  hasText?: boolean;
  hasImages?: boolean;
  /** What is happening while it saves, when that takes a while. */
  progress?: string;
  /** What the page knows about a save that failed. */
  problem?: string;
  onSave: (at: number, channels: CalendarChannels) => Promise<void>;
  /** `saved` tells the page to clear what is now in the calendar. */
  onClose: (saved: boolean) => void;
};

/** Asks when and where to publish, saves it, and says where to find it. */
export const ScheduleDialog = ({
  owner, kind, day, hasText = true, hasImages, progress, problem, onSave, onClose,
}: ScheduleDialogProps) => {
  const { t } = useTranslation('calendar');
  const label = useMomentLabel();
  const x = useXAccount(owner);
  const [plan, setPlan] = useState<Plan>(() => {
    const at = suggestedMoment(Date.now(), day);
    return { day: dayKey(at), time: timeKey(at), channels: { superhero: true, x: false } };
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<number>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // React passes events of a portal to the form around it, which would publish now.
    event.stopPropagation();
    if (saving) return;
    const read = readPlan(plan, Date.now());
    if ('error' in read) { setError(t(read.error)); return; }
    setError('');
    setSaving(true);
    try {
      await onSave(read.at, plan.channels);
      setSaved(read.at);
    } catch (cause) {
      setError(cause instanceof CalendarStorageError ? t(`storage_${cause.code}`)
        : t('saveFailed', { message: cause instanceof Error ? cause.message : '' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(saved !== undefined); }}>
      <DialogContent className="cal-dialog" hideClose={saving}>
        {saved !== undefined ? (
          <>
            <DialogTitle>
              <Check size={22} aria-hidden="true" />
              {' '}
              {t('scheduledTitle')}
            </DialogTitle>
            <DialogDescription>{t('scheduledText', { time: label(saved) })}</DialogDescription>
            <div className="cal-actions">
              <Link className="cal-button cal-button--main" to={`/calendar?day=${dayKey(saved)}`} onClick={() => onClose(true)}>{t('openCalendar')}</Link>
              <button type="button" className="cal-button" onClick={() => onClose(true)}>{t('done')}</button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <DialogTitle>{t(`schedule_${kind}`)}</DialogTitle>
            <DialogDescription>{t('savedHere')}</DialogDescription>
            <TimeFields plan={plan} onChange={setPlan} disabled={saving} />
            <ChannelFields
              plan={plan}
              onChange={setPlan}
              kind={kind}
              x={x}
              hasText={hasText}
              hasImages={hasImages}
              disabled={saving}
            />
            {error && <p className="cal-error" role="alert">{[error, problem].filter(Boolean).join(' ')}</p>}
            {saving && <p role="status">{progress || t('saving')}</p>}
            <div className="cal-actions">
              <button type="submit" className="cal-button cal-button--main" disabled={saving}>{t('schedule')}</button>
              <button type="button" className="cal-button" disabled={saving} onClick={() => onClose(false)}>{t('cancel')}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
