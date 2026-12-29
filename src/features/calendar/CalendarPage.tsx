import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  Bell, ChevronLeft, ChevronRight, Plus, RefreshCw,
} from 'lucide-react';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { useAccount } from '@/hooks/useAccount';
import { explainSchedule } from './explain-schedule';
import { ItemDialog } from './ItemDialog';
import { ItemForm } from './ItemForm';
import { headingOf, KIND_ICONS, PhaseLabel } from './ItemState';
import {
  addMonths, dayFromKey, dayKey, firstWeekday, isLate, monthDays, phaseOf,
} from './time';
import type { CalendarItem } from './types';
import { useAutomatic, useSchedulingConfig } from './useAutomatic';
import { useCalendarItems, useNow } from './useCalendar';
import { useMomentLabel } from './useMomentLabel';
import { usePublish } from './usePublish';
import { useXAccount } from './useXAccount';
import { XAccountBar } from './XAccountBar';
import './calendar.css';

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...TIME, day: 'numeric', month: 'short' };
const DAY: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };

const reminderState = () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission);

const ItemButton = ({
  item, now, dated, onOpen,
}: {
  item: CalendarItem; now: number; dated: boolean; onOpen: () => void;
}) => {
  const { t } = useTranslation('calendar');
  const label = useMomentLabel();
  const phase = phaseOf(item, now);
  const format = dated ? DATE_TIME : TIME;
  const Icon = KIND_ICONS[item.content.kind];
  return (
    <button type="button" className={`cal-item cal-item--${phase}`} onClick={onOpen}>
      <span className="cal-item-meta">
        <Icon size={14} aria-hidden="true" />
        {t(`kind_${item.content.kind}`)}
        <time dateTime={new Date(item.at).toISOString()}>{label(item.at, format)}</time>
      </span>
      <span className="cal-item-title" dir="auto">{headingOf(item.content) || t('imagePost')}</span>
      <span className="cal-item-meta">
        <PhaseLabel phase={phase} late={isLate(item, now)} />
        <span>{[item.channels.superhero && 'Superhero', item.channels.x && 'X'].filter(Boolean).join(' + ')}</span>
      </span>
    </button>
  );
};

const Calendar = ({ owner }: { owner: string }) => {
  const { t, i18n } = useTranslation('calendar');
  const label = useMomentLabel();
  const [params, setParams] = useSearchParams();
  const now = useNow();
  const {
    items, error, loading, reload,
  } = useCalendarItems(owner);
  const x = useXAccount(owner);
  const {
    publish, running, failure, clearFailure,
  } = usePublish();
  const [month, setMonth] = useState(() => dayFromKey(params.get('day')) ?? new Date());
  const [adding, setAdding] = useState<{ day?: string }>();
  const [editing, setEditing] = useState<string>();
  const [reminders, setReminders] = useState(reminderState);
  const config = useSchedulingConfig();
  const automatic = useAutomatic(owner);
  const [syncError, setSyncError] = useState('');
  const sync = async () => {
    setSyncError('');
    try { await automatic.sync(); } catch (cause) { setSyncError(explainSchedule(t, cause)); }
  };

  const weekStart = firstWeekday(i18n.language, navigator.language);
  const days = useMemo(() => monthDays(month, weekStart), [month, weekStart]);
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    items.forEach((item) => {
      const key = dayKey(item.at);
      map.set(key, [...(map.get(key) ?? []), item]);
    });
    return map;
  }, [items]);
  const today = dayKey(now);
  const opened = items.find(({ id }) => id === params.get('item'));
  const edited = items.find(({ id }) => id === editing);
  const open = (id?: string) => {
    clearFailure();
    setParams(id ? { item: id } : {}, { replace: true });
  };
  const isDue = (item: CalendarItem) => ['ready', 'missed', 'opened'].includes(phaseOf(item, now));
  const due = items.filter(isDue);
  const inMonth = (day: Date) => day.getMonth() === month.getMonth();
  const list = (own: CalendarItem[], dated = false) => (
    <ul>
      {own.map((item) => (
        <li key={item.id}>
          <ItemButton item={item} now={now} dated={dated} onOpen={() => open(item.id)} />
        </li>
      ))}
    </ul>
  );
  const monthIsEmpty = !days.some((day) => inMonth(day) && byDay.has(dayKey(day)));

  return (
    <>
      <div className="cal-top">
        <XAccountBar address={owner} x={x} />
        {reminders === 'default' && (
          <button
            type="button"
            className="cal-button cal-button--small"
            onClick={() => { Notification.requestPermission().then(setReminders, () => {}); }}
          >
            <Bell size={16} aria-hidden="true" />
            {t('remind')}
          </button>
        )}
        {config && (
          <button type="button" className="cal-button cal-button--small" disabled={!!automatic.step} onClick={sync}>
            <RefreshCw size={16} aria-hidden="true" />
            {t('autoSync')}
          </button>
        )}
      </div>
      {automatic.step && <p role="status">{t(`autoStep_${automatic.step}`)}</p>}
      {syncError && <p className="cal-error" role="alert">{syncError}</p>}
      {reminders !== 'denied' && <p className="cal-hint">{t('remindHint')}</p>}
      {error && (
        <div className="cal-error" role="alert">
          {t(`storage_${error.code}`)}
          {' '}
          <button type="button" className="cal-button cal-button--small" onClick={reload}>{t('retry')}</button>
        </div>
      )}
      {!!due.length && (
        <section className="cal-due" aria-labelledby="cal-due-title">
          <h2 id="cal-due-title">{t('dueTitle')}</h2>
          {list(due, true)}
        </section>
      )}
      <div className="cal-bar">
        <h2 aria-live="polite">{label(month.getTime(), { month: 'long', year: 'numeric' })}</h2>
        <div>
          <button type="button" className="cal-button cal-button--icon" aria-label={t('previous')} onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={20} aria-hidden="true" /></button>
          <button type="button" className="cal-button" onClick={() => setMonth(new Date())}>{t('today')}</button>
          <button type="button" className="cal-button cal-button--icon" aria-label={t('next')} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={20} aria-hidden="true" /></button>
        </div>
        <button type="button" className="cal-button cal-button--main" disabled={!!error} onClick={() => setAdding({})}>
          <Plus size={18} aria-hidden="true" />
          {t('add')}
        </button>
      </div>
      {!loading && !error && !items.length && <p className="cal-empty">{t('empty')}</p>}
      {!!items.length && monthIsEmpty && <p className="cal-empty cal-empty--month">{t('emptyMonth')}</p>}
      <div className="cal-grid" aria-busy={loading}>
        <div className="cal-weekdays" aria-hidden="true">
          {days.slice(0, 7).map((day) => <span key={day.getDay()}>{label(day.getTime(), { weekday: 'short' })}</span>)}
        </div>
        <ol className="cal-days">
          {days.map((day) => {
            const key = dayKey(day);
            const own = byDay.get(key) ?? [];
            const name = label(day.getTime(), DAY);
            const classes = [
              'cal-day',
              !inMonth(day) && 'cal-day--other',
              key === today && 'cal-day--today',
              !own.length && 'cal-day--empty',
            ];
            return (
              <li key={key} className={classes.filter(Boolean).join(' ')} aria-current={key === today ? 'date' : undefined}>
                <h3>
                  <span className="cal-day-name">{name}</span>
                  <span className="cal-day-number" aria-hidden="true">{label(day.getTime(), { day: 'numeric' })}</span>
                </h3>
                {key >= today && !error && (
                  <button type="button" className="cal-day-add" aria-label={t('addOn', { day: name })} onClick={() => setAdding({ day: key })}>
                    <Plus size={16} aria-hidden="true" />
                  </button>
                )}
                {!!own.length && list(own)}
              </li>
            );
          })}
        </ol>
      </div>
      {adding && (
        <ItemForm owner={owner} day={adding.day} x={x} onClose={() => setAdding(undefined)} />
      )}
      {edited && (
        <ItemForm owner={owner} item={edited} x={x} onClose={() => setEditing(undefined)} />
      )}
      {opened && !edited && (
        <ItemDialog
          key={opened.id}
          item={opened}
          now={now}
          step={running?.id === opened.id ? running.step : undefined}
          failure={failure?.id === opened.id ? failure.message : undefined}
          busy={!!running}
          onPublish={() => publish(opened)}
          onEdit={() => setEditing(opened.id)}
          onClose={() => open()}
        />
      )}
    </>
  );
};

export const CalendarPage = () => {
  const { t } = useTranslation('calendar');
  const { activeAccount } = useAccount();
  const config = useSchedulingConfig();
  return (
    <div className="story-page cal-page">
      <header className="cal-head">
        <h1>{t('title')}</h1>
        <p>{[t('savedHere'), config && t('autoAbout')].filter(Boolean).join(' ')}</p>
      </header>
      {activeAccount ? <Calendar key={activeAccount} owner={activeAccount} /> : (
        <div className="cal-signin">
          <p>{t('signIn')}</p>
          <ConnectWalletButton />
        </div>
      )}
    </div>
  );
};
