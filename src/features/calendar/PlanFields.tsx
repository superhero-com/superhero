import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { dayKey, momentFrom } from './time';
import type { CalendarChannels, CalendarKind } from './types';
import type { XAccount } from './useXAccount';

export type Plan = { day: string; time: string; channels: CalendarChannels };

/** The moment a plan names, or the key of what is wrong with it. */
export function readPlan(plan: Plan, now: number): { at: number } | { error: string } {
  if (!plan.channels.superhero && !plan.channels.x) return { error: 'noChannel' };
  const at = momentFrom(plan.day, plan.time);
  if (at === undefined) return { error: 'badTime' };
  return at <= now ? { error: 'pastTime' } : { at };
}

export const TimeFields = ({ plan, onChange, disabled }: {
  plan: Plan; onChange: (plan: Plan) => void; disabled?: boolean;
}) => {
  const { t } = useTranslation('calendar');
  const id = useId();
  return (
    <div className="cal-fields">
      <label htmlFor={`${id}-day`}>
        {t('date')}
        <input id={`${id}-day`} type="date" required disabled={disabled} min={dayKey(Date.now())} value={plan.day} onChange={(event) => onChange({ ...plan, day: event.target.value })} />
      </label>
      <label htmlFor={`${id}-time`}>
        {t('time')}
        <input id={`${id}-time`} type="time" required disabled={disabled} value={plan.time} onChange={(event) => onChange({ ...plan, time: event.target.value })} />
      </label>
      <small>{t('zone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}</small>
    </div>
  );
};

export const ChannelFields = ({
  plan, onChange, kind, x, hasText = true, hasImages, onSuperhero, disabled,
}: {
  plan: Plan;
  onChange: (plan: Plan) => void;
  kind: CalendarKind;
  x: XAccount;
  hasText?: boolean;
  hasImages?: boolean;
  /** It is signed and paid for on Superhero, so it stays there. */
  onSuperhero?: boolean;
  disabled?: boolean;
}) => {
  const { t } = useTranslation('calendar');
  const id = useId();
  const { channels } = plan;
  const set = (next: Partial<CalendarChannels>) => onChange({
    ...plan, channels: { ...channels, ...next },
  });
  const canUseX = x.state === 'linked' && hasText;
  let xNote = t(x.state === 'pending' ? 'xPending' : 'xLinkFirst');
  if (x.state === 'loading') xNote = t('xLoading');
  if (x.state === 'error') xNote = t('xError');
  if (x.state === 'linked') {
    xNote = t(kind === 'post' ? 'xHow' : 'xAfter');
    if (hasImages && kind === 'post') xNote = t('xTextOnly');
    if (!hasText) xNote = t('xNeedsText');
  }
  return (
    <fieldset className="cal-channels" disabled={disabled}>
      <legend>{t('where')}</legend>
      <label htmlFor={`${id}-superhero`}>
        <Checkbox
          id={`${id}-superhero`}
          checked={channels.superhero}
          // Only a post can go to X alone: X gets the Superhero link of the others.
          disabled={disabled || onSuperhero || kind !== 'post' || !canUseX}
          onCheckedChange={(checked) => set({ superhero: checked === true })}
        />
        <span>Superhero</span>
      </label>
      <label htmlFor={`${id}-x`}>
        <Checkbox
          id={`${id}-x`}
          checked={channels.x && canUseX}
          disabled={disabled || !canUseX}
          aria-describedby={`${id}-x-note`}
          onCheckedChange={(checked) => set({ x: checked === true })}
        />
        <span>
          X
          {x.state === 'linked' && <bdi>{` @${x.username}`}</bdi>}
        </span>
      </label>
      <small id={`${id}-x-note`}>{xNote}</small>
    </fieldset>
  );
};
