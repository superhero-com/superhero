import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Clapperboard } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import './shorts-studio-analytics.css';
import { shortsMediaUrl } from './shorts-media';
import { StudioSkeleton } from './shorts-studio-skeleton';
import {
  formatDate, formatDecimal, formatDuration, formatNumber,
} from './shorts-format';
import type { Performance } from './types';
import type { useShorts } from './use-shorts';

type State = ReturnType<typeof useShorts>;
type Measure = 'views' | 'reach' | 'watchSeconds' | 'averageSeconds' | 'completion';
type Metric = { key: Measure; label: string; value: string; detail: string };

const sections = ['overview', 'reach', 'engagement'] as const;
const comparison = (p: Performance) => {
  if (p.previousPartial || p.partial) return i18n.t('shorts:analytics.comparisonPending');
  if (!p.previous.views) return i18n.t(p.summary.views ? 'shorts:analytics.noPriorActivity' : 'shorts:analytics.noChange');
  const delta = ((p.summary.views - p.previous.views) / p.previous.views) * 100;
  return i18n.t('shorts:analytics.comparison', { delta: `${delta >= 0 ? '+' : ''}${formatDecimal(delta)}` });
};
const metricCopy = (metric: Metric) => (
  <>
    <span>{metric.label}</span>
    <strong>{metric.value}</strong>
    <small>{metric.detail}</small>
  </>
);
const Trend = ({ p, metrics }: { p: Performance; metrics: Metric[] }) => {
  const { t } = useTranslation('shorts');
  const [selected, setSelected] = useState<Measure>(metrics[0].key);
  const metric = metrics.find((item) => item.key === selected) || metrics[0];
  const measure = metric.key;
  const { series } = p;
  const unavailable = (at: number) => at + 86400000 <= p.since;
  const values = series.map((row) => (unavailable(row.at) ? null : row[measure]));
  const maximum = measure === 'completion' ? 1 : Math.max(1, ...values.map((v) => v ?? 0));
  const label = (value: number) => {
    if (measure === 'completion') return `${formatDecimal(value * 100)}%`;
    if (measure === 'watchSeconds' || measure === 'averageSeconds') return formatDuration(value);
    return formatDecimal(value);
  };
  const valueLabel = (i: number) => {
    if (values[i] === null) return t('analytics.notMeasured');
    return label(values[i]!);
  };
  const points = values.map((value, i) => (value === null ? null : {
    x: values.length === 1 ? 500 : 8 + (i / (values.length - 1)) * 984,
    y: 188 - (value / maximum) * 172,
  }));
  const path = points.map((point, i) => (point ? `${i && points[i - 1] ? 'L' : 'M'}${point.x},${point.y}` : '')).join(' ');
  const hasData = points.some(Boolean);
  return (
    <section className="ss-panel ss-performance-panel" aria-label={t('analytics.chart')}>
      <div className="ss-metric-tabs" role="group" aria-label={t('analytics.chartMetric')}>
        {metrics.map((item) => (
          <button type="button" key={item.key} className="ss-metric" aria-pressed={item.key === measure} onClick={() => setSelected(item.key)}>
            {metricCopy(item)}
          </button>
        ))}
      </div>
      <div className="ss-performance-body">
        <div className="ss-chart-caption">
          <h2>{metric.label}</h2>
          <span>{t('analytics.daily')}</span>
        </div>
        {hasData ? (
          <div className="ss-line-chart" role="img" aria-label={t('analytics.chartLabel', { metric: metric.label.toLowerCase(), days: p.days })}>
            <svg viewBox="0 0 1000 204" preserveAspectRatio="none" aria-hidden="true">
              {[16, 102, 188].map((y) => <line key={y} x1="0" x2="1000" y1={y} y2={y} className="ss-chart-gridline" />)}
              <path d={path} className="ss-chart-line" vectorEffect="non-scaling-stroke" />
              {points.map((point, i) => point && (
                <circle key={series[i].at} cx={point.x} cy={point.y} r="3" className="ss-chart-point">
                  <title>{`${formatDate(series[i].at)}: ${label(values[i]!)}`}</title>
                </circle>
              ))}
            </svg>
            <div className="ss-chart-scale" aria-hidden="true">
              <span>{label(maximum)}</span>
              <span>{label(maximum / 2)}</span>
              <span>{label(0)}</span>
            </div>
          </div>
        ) : <div className="ss-chart-empty">{t('analytics.chartEmpty')}</div>}
        <div className="ss-chart-axis">
          <span>{formatDate(p.start)}</span>
          <span>{formatDate(p.end - 1)}</span>
        </div>
        <details className="ss-chart-data">
          <summary>{t('analytics.dailyData')}</summary>
          <div className="ss-table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('analytics.dateUtc')}</th>
                  <th scope="col">{metric.label}</th>
                </tr>
              </thead>
              <tbody>
                {series.map((row, i) => (
                  <tr key={row.at}>
                    <td>{new Date(row.at).toISOString().slice(0, 10)}</td>
                    <td>{valueLabel(i)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  );
};
const Retention = ({ p }: { p: Performance }) => {
  const { t } = useTranslation('shorts');
  return (
    <section className="ss-panel">
      <h2>{t('analytics.retention')}</h2>
      <p>{p.summary.completion === null ? t('analytics.retentionWaiting') : t('analytics.retentionSummary', { percent: formatDecimal(p.summary.completion * 100) })}</p>
      {p.summary.views > 0 && p.summary.retention.length ? (
        <div className="ss-retention">
          {p.summary.retention.map((row) => (
            <div key={row.at}>
              <span>{t('analytics.retentionRow', { percent: row.at })}</span>
              <meter min={0} max={p.summary.views} value={row.viewers} aria-label={t('analytics.retentionRow', { percent: row.at })} />
              <b>{row.viewers}</b>
            </div>
          ))}
        </div>
      ) : <p className="ss-card-empty">{t('analytics.retentionEmpty')}</p>}
      <small>{t('analytics.retentionNote')}</small>
    </section>
  );
};
const Sources = ({ p }: { p: Performance }) => {
  const { t } = useTranslation('shorts');
  const sourceLabel = (source: string) => t(`analytics.sources.${source}`, { defaultValue: source.replace(/-/g, ' ') });
  const sources = p.sources.filter((row) => row.source !== 'saved' || (row.suppressed === false && (row.views || 0) > 0));
  const maximum = Math.max(1, ...sources.map((row) => (row.suppressed ? 0 : row.views || 0)));
  return (
    <section className="ss-panel">
      <h2>{t('analytics.sourcesTitle')}</h2>
      <p>{t('analytics.measuredViews')}</p>
      <div className="ss-source-bars">
        {sources.map((row) => (
          <div key={row.source}>
            <span>{sourceLabel(row.source)}</span>
            {row.suppressed ? <small>{t('analytics.notEnoughData')}</small> : (
              <>
                <meter
                  min={0}
                  max={maximum}
                  value={row.views || 0}
                  aria-label={sourceLabel(row.source)}
                />
                <b>{formatNumber(row.views || 0)}</b>
              </>
            )}
          </div>
        ))}
      </div>
      {!sources.length && <p className="ss-card-empty">{t('analytics.sourcesEmpty')}</p>}
      <small>{t('analytics.sourcesNote')}</small>
    </section>
  );
};
const TopShorts = ({ s, p }: { s: State; p: Performance }) => {
  const { t } = useTranslation('shorts');
  const videos = [...(p.topShorts ?? s.dashboard?.shorts ?? [])]
    .filter((v) => p.videos[v.id]?.views > 0)
    .sort((a, b) => p.videos[b.id].views - p.videos[a.id].views).slice(0, 5);
  return (
    <section className="ss-panel ss-top-shorts">
      <div className="sh-section-head">
        <div>
          <h2>{t('analytics.topShorts')}</h2>
          <p>{t('analytics.measuredViews')}</p>
        </div>
        <Link className="ss-text-link" to="/shorts/studio/content?sort=views">
          {t('common.viewAll')}
          <ArrowUpRight size={14} />
        </Link>
      </div>
      {videos.length ? videos.map((v, i) => (
        <Link key={v.id} to={`/shorts/studio/video/${encodeURIComponent(v.id)}?panel=analytics`}>
          <span className="ss-rank">{i + 1}</span>
          {v.status === 'active' ? <img src={shortsMediaUrl(v.id, 'poster.jpg')} alt="" loading="lazy" /> : <Clapperboard size={18} />}
          <span><bdi>{v.title}</bdi></span>
          <b>{formatNumber(p.videos[v.id].views)}</b>
        </Link>
      )) : <p className="ss-card-empty">{t('analytics.topShortsEmpty')}</p>}
    </section>
  );
};
export const StudioAnalytics = ({ s, compact = false }: { s: State; compact?: boolean }) => {
  const { t } = useTranslation('shorts');
  const [params] = useSearchParams();
  const section = sections.find((value) => value === params.get('analytics')) || 'overview';
  const p = s.performance;
  if (!p) {
    return s.performanceError ? (
      <div className="ss-panel ss-data-error" role="alert">
        <div>
          <h2>{t('analytics.failed')}</h2>
          <p>{s.performanceError}</p>
        </div>
        <button type="button" onClick={s.refreshPerformance}>{t('common.tryAgain')}</button>
      </div>
    ) : <StudioSkeleton page={compact ? 'summary' : 'analytics'} label={t('analytics.loading')} />;
  }
  const m = p.summary;
  const metrics: Record<Measure, Metric> = {
    views: {
      key: 'views', label: t('analytics.views'), value: formatNumber(m.views), detail: comparison(p),
    },
    reach: {
      key: 'reach', label: t('analytics.reach'), value: formatNumber(m.reach), detail: t('analytics.reachText'),
    },
    watchSeconds: {
      key: 'watchSeconds', label: t('analytics.watchTime'), value: formatDuration(m.watchSeconds), detail: m.averageSeconds === null ? t('analytics.watchTimeEmpty') : t('analytics.watchTimeAverage', { duration: formatDuration(m.averageSeconds) }),
    },
    averageSeconds: {
      key: 'averageSeconds', label: t('analytics.averageDuration'), value: m.averageSeconds === null ? '—' : formatDuration(m.averageSeconds), detail: t('analytics.averageDurationText'),
    },
    completion: {
      key: 'completion', label: t('analytics.completion'), value: m.completion === null ? '—' : `${formatDecimal(m.completion * 100)}%`, detail: t('analytics.completionText'),
    },
  };
  let keys: Measure[] = ['views', 'watchSeconds', 'reach', 'completion'];
  if (!compact && section === 'reach') keys = ['views', 'reach'];
  if (!compact && section === 'engagement') keys = ['watchSeconds', 'averageSeconds', 'completion'];
  const selectedMetrics = keys.map((key) => metrics[key]);
  return (
    <div className={compact ? 'ss-analytics-summary' : 'ss-analytics'}>
      {s.performanceError && (
      <div className="ss-panel ss-data-error" role="alert">
        <p>{t('analytics.stale')}</p>
        <button type="button" onClick={s.refreshPerformance}>{t('common.tryAgain')}</button>
      </div>
      )}
      <div className="ss-analytics-toolbar">
        {compact ? <b>{t('analytics.yours')}</b> : (
          <nav className="ss-section-tabs" aria-label={t('analytics.sectionsLabel')}>
            {sections.map((value) => {
              const next = new URLSearchParams(params);
              next.set('analytics', value);
              return <Link key={value} to={{ search: `?${next}` }} aria-current={section === value ? 'page' : undefined}>{t(`analytics.sections.${value}`)}</Link>;
            })}
          </nav>
        )}
        <div className="ss-analytics-period">
          <span>{`${formatDate(p.start)} – ${formatDate(p.end - 1)} · UTC`}</span>
          <select aria-label={t('analytics.period')} value={s.days} onChange={(e) => s.setDays(Number(e.target.value))}>{[7, 28, 90].map((days) => <option key={days} value={days}>{t('common.lastDays', { count: days })}</option>)}</select>
        </div>
      </div>
      {compact ? <div className="ss-metrics ss-metrics-strip">{selectedMetrics.map((metric) => <div className="ss-metric" key={metric.key}>{metricCopy(metric)}</div>)}</div>
        : <Trend key={`${section}-${s.videoId || 'channel'}`} p={p} metrics={selectedMetrics} />}
      {!compact && (
        <div className="ss-two-col ss-analytics-cards">
          {section !== 'engagement' && <Sources p={p} />}
          {section === 'engagement' || s.videoId ? <Retention p={p} /> : <TopShorts s={s} p={p} />}
          {section === 'engagement' && (
          <section className="ss-panel">
            <h2>{t('analytics.howTitle')}</h2>
            <p>{t('analytics.howWatchTime')}</p>
            <p>{t('analytics.howViews')}</p>
            <p>{t('analytics.howCompletion')}</p>
            <small>{t('analytics.howAutomatic')}</small>
          </section>
          )}
        </div>
      )}
      <div className="ss-analytics-notes">
        <details className="ss-measurement-note">
          <summary>{t(p.partial ? 'analytics.aboutPartial' : 'analytics.about')}</summary>
          <p>{t('analytics.aboutEstimates')}</p>
          <p>
            {t('analytics.aboutStarted', { date: formatDate(p.since) })}
            {' '}
            {p.partial && `${t('analytics.aboutPartialPeriod')} `}
            {t('analytics.aboutCounting')}
          </p>
          <p>{t('analytics.aboutWatchTime')}</p>
          <p>{t('analytics.aboutReach', { formatted: formatNumber(m.reach) })}</p>
        </details>
        {compact && (
        <Link className="ss-text-link ss-analytics-link" to="/shorts/studio/analytics">
          {t('analytics.explore')}
          <ArrowUpRight size={15} />
        </Link>
        )}
      </div>
    </div>
  );
};
