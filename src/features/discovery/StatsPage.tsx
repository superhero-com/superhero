import { useState } from 'react';
import { useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight, ChevronLeft, ChevronRight, Settings2,
} from 'lucide-react';
import {
  Bubble, Feed, Tag, Chart,
} from '@/components/layout/app-header/InkIcons';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { useStatsPreference } from '@/hooks/useStatsPreference';
import { Story } from './Story';
import {
  type Metric, type DailyPoint, activity, cacheOptions, reportDates, topics,
} from './activityData';
import './Activity.css';

const metrics = [
  ['posts', Feed], ['replies', Bubble], ['launches', Tag], ['transactions', Chart],
] as const;

function useFormat() {
  const { t, i18n } = useTranslation('common');
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, {
    timeZone: 'UTC', day: 'numeric', month: 'short',
  });
  const number = (value?: number) => value?.toLocaleString(i18n.language) ?? '—';
  return { date, number, t };
}

type ChartProps = {
  series: DailyPoint[];
  metric: Metric;
  setMetric: (metric: Metric) => void;
};

const DailyChart = ({ series, metric, setMetric }: ChartProps) => {
  const { date, number, t } = useFormat();
  const [selected, setSelected] = useState<number>();
  const last = series.length - 1;
  const peak = Math.max(0, ...series.map((row) => row[metric] ?? 0));
  const index = selected ?? series.findIndex((row) => (row[metric] ?? 0) === peak);
  const current = series[index];
  const label = t(`pulse.metrics.${metric}`);
  const missing = series.filter((row) => row[metric] == null).length;

  return (
    <>
      <div className="pulse-metrics" role="group" aria-label={t('pulse.metric')}>
        {metrics.map(([id, Icon]) => {
          const values = series.flatMap((row) => row[id] ?? []);
          const total = values.length ? values.reduce((a, b) => a + b, 0) : undefined;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={id === metric}
              onClick={() => { setMetric(id); setSelected(undefined); }}
            >
              <span>
                <Icon aria-hidden size={18} />
                {t(`pulse.metrics.${id}`)}
              </span>
              {' '}
              <strong dir="ltr">{number(total)}</strong>
            </button>
          );
        })}
      </div>
      <div className="pulse-chart">
        <div className="pulse-line">
          <h2 className="story-heading">{label}</h2>
          <div className="pulse-day" dir="ltr">
            <button type="button" aria-label={t('pulse.prev')} disabled={!index} onClick={() => setSelected(index - 1)}>
              <ChevronLeft size={17} />
            </button>
            <output>
              {date(current.date)}
              {' '}
              ·
              {' '}
              <b>{number(current[metric])}</b>
            </output>
            <button type="button" aria-label={t('pulse.next')} disabled={index === last} onClick={() => setSelected(index + 1)}>
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
        <div className="pulse-bars" aria-label={label} role="group" dir="ltr">
          {series.map((row, i) => {
            const value = row[metric];
            return (
              <button
                key={row.date}
                type="button"
                aria-label={`${date(row.date)}, ${label} ${value == null ? t('pulse.unreported') : number(value)}`}
                aria-pressed={index === i}
                data-missing={value == null}
                onClick={() => setSelected(i)}
                onMouseEnter={() => setSelected(i)}
              >
                <span style={{ height: `${peak && value ? (100 * value) / peak : 0}%` }} />
              </button>
            );
          })}
        </div>
        <div className="pulse-axis" dir="ltr">
          <span>{date(series[0].date)}</span>
          <span>{date(series[Math.floor(last / 2)].date)}</span>
          <span>{date(series[last].date)}</span>
        </div>
        <p className="pulse-scope">{t(`pulse.notes.${metric}`)}</p>
        {missing > 0 && <p className="pulse-gap">{t('pulse.missing', { count: missing, days: series.length })}</p>}
      </div>
    </>
  );
};

const ActivityReport = () => {
  const { date, t, number } = useFormat();
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<Metric>('posts');
  const dates = reportDates(days);
  const period = [dates[0], dates[days - 1]];
  const daily = useQuery({
    ...cacheOptions, queryKey: ['public-stats', ...period], queryFn: () => activity(dates),
  });
  const tags = useQuery({
    ...cacheOptions, queryKey: ['public-topics', ...period], queryFn: () => topics(dates),
  });

  return (
    <>
      <div className="pulse-line">
        <div className="story-tabs" role="group" aria-label={t('pulse.period')}>
          {[7, 30].map((n) => (
            <button type="button" aria-pressed={days === n} key={n} onClick={() => setDays(n)}>
              {t('pulse.days', { count: n })}
            </button>
          ))}
        </div>
        <span className="pulse-scope">{`${period.map(date).join(' – ')} UTC`}</span>
      </div>
      {daily.isPending && <p role="status">{t('discovery:loading')}</p>}
      {daily.isError && (
        <div role="alert" className="pulse-error">
          {t('pulse.error')}
          <button type="button" className="story-button" onClick={() => daily.refetch()}>{t('discovery:retry')}</button>
        </div>
      )}
      {daily.data && (
        <DailyChart key={period.join()} series={daily.data} metric={metric} setMetric={setMetric} />
      )}
      <section className="pulse-topics">
        <h2 className="story-heading">{t('pulse.topics')}</h2>
        {tags.isPending && <p role="status">{t('discovery:loading')}</p>}
        {tags.isError && (
          <button type="button" className="story-button" onClick={() => tags.refetch()}>{t('discovery:retry')}</button>
        )}
        {tags.data?.length === 0 && <p>{t('pulse.empty')}</p>}
        <div>
          {tags.data?.map(({ topic_name: name, post_count: count }) => (
            <Link key={name} to={`/trends/tokens/${encodeURIComponent(name.toUpperCase())}`}>
              <bdi>
                #
                {name.toUpperCase()}
              </bdi>
              <span>{number(count)}</span>
              <ArrowUpRight size={16} aria-hidden />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
};

const StatsPage = () => {
  const { t } = useTranslation('common');
  const [enabled] = useStatsPreference();
  const openSettings = useSetAtom(contentSettingsOpenAtom);
  const intro = t(enabled ? 'pulse.statsIntro' : 'pulse.locked');
  return (
    <main className="story-page pulse pulse-stats">
      <Story section={t('pulse.public')} title={t('nav.stats')} intro={intro}>
        {!enabled && (
          <div className="story-actions">
            <button type="button" className="story-go" onClick={() => openSettings(true)}>
              <Settings2 aria-hidden />
              {t('nav.settings')}
            </button>
          </div>
        )}
      </Story>
      {enabled && <ActivityReport />}
      <div className="story-actions">
        <Link to="/trends/tokens?view=leaderboard">
          {t('nav.leaderboard')}
          <ArrowUpRight aria-hidden />
        </Link>
      </div>
    </main>
  );
};

export default StatsPage;
