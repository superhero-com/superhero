import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowDown, ArrowUp, ArrowUpRight, BarChart3, Clapperboard, Search,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StudioSkeleton } from './shorts-studio-skeleton';
import { shortsMediaUrl } from './shorts-media';
import { feedLabel, guidelinesStatus, publicationStatus } from './shorts-guidelines';
import { formatDate, formatNumber, topicLabel } from './shorts-format';
import type { useShorts } from './use-shorts';
import { translatedTopicMatches } from './use-shorts-studio-read';

const states = ['all', 'published', 'draft', 'withdrawn'];
const sorts = ['newest', 'oldest', 'likes', 'likes-asc', 'views', 'views-asc'];
const PAGE_SIZE = 10;

export const StudioContent = ({
  s, compact = false,
}: { s: ReturnType<typeof useShorts>; compact?: boolean }) => {
  const { t, i18n } = useTranslation('shorts');
  const [params, setParams] = useSearchParams();
  const library = useRef<HTMLElement>(null);
  const paged = !!s.config?.studioPaging;
  const remote = !compact && paged ? s.studioContent : undefined;
  const data = remote?.data;
  // Summary counts cover the same creator's whole library, independent of filters.
  // Keep them visible while the new page loads, without retaining its old rows.
  const counts = data?.counts ?? s.dashboard?.library;
  const viewsAvailable = paged || (!!s.performance && !s.performanceError);
  const completeViews = paged
    || (viewsAvailable && s.performance?.videoBreakdown?.complete !== false);
  const search = compact ? '' : params.get('q') || '';
  const searchTopics = translatedTopicMatches(search, s.config?.topics);
  // Another language can match other topics, and the API rejects a cursor from a different search.
  const searchLanguage = useRef(i18n.language);
  useEffect(() => {
    if (searchLanguage.current === i18n.language) return;
    searchLanguage.current = i18n.language;
    if (!search || !params.has('cursor')) return;
    const next = new URLSearchParams(params);
    next.delete('cursor');
    setParams(next, { replace: true });
  }, [i18n.language, params, search, setParams]);
  const status = !compact && states.some((value) => value === params.get('status')) ? params.get('status')! : 'all';
  const requestedSort = compact ? 'newest' : params.get('sort') || 'newest';
  const validSort = sorts.includes(requestedSort)
    && (!requestedSort.startsWith('views') || completeViews);
  const sort = validSort ? requestedSort : 'newest';
  const videos = s.dashboard?.shorts || [];
  const legacyRows = videos.filter((v) => (status === 'all' || publicationStatus(v) === status)
    && (`${v.title} ${v.topic}`.toLowerCase().includes(search.trim().toLowerCase()) || searchTopics.includes(v.topic)))
    .sort((a, b) => {
      if (sort.startsWith('likes')) return (b.likes - a.likes) * (sort === 'likes-asc' ? -1 : 1);
      if (sort.startsWith('views') && viewsAvailable) return ((s.performance?.videos[b.id]?.views ?? 0) - (s.performance?.videos[a.id]?.views ?? 0)) * (sort === 'views-asc' ? -1 : 1);
      return sort === 'oldest' ? (a.createdAt || 0) - (b.createdAt || 0) : (b.createdAt || 0) - (a.createdAt || 0);
    });
  const rows = paged && !compact ? data?.items || [] : legacyRows;
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const requestedPage = Number(params.get('page'));
  const page = compact || !Number.isSafeInteger(requestedPage)
    ? 1
    : Math.min(pageCount, Math.max(1, requestedPage));
  let shown = rows;
  if (compact) shown = rows.slice(0, 4);
  else if (!paged) shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const statusCount = (value: string) => {
    if (paged) return counts?.[value as keyof typeof counts] ?? '—';
    return value === 'all' ? videos.length : videos.filter((v) => publicationStatus(v) === value).length;
  };
  const changedPage = paged && params.has('cursor');
  const filtered = !!search || status !== 'all';
  let empty = 'empty';
  if (filtered) empty = 'noMatch';
  if (changedPage) empty = 'changed';
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    if (key !== 'cursor') next.delete('cursor');
    setParams(next, { replace: true });
    if (key === 'page' || key === 'cursor') library.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  };
  const reset = () => setParams({}, { replace: true });
  const sortDirection = (descending: string, ascending: string) => {
    if (compact) return 'none';
    if (sort === descending) return 'descending';
    if (sort === ascending) return 'ascending';
    return 'none';
  };
  return (
    <section ref={library} className={`ss-panel ss-library ${compact ? 'ss-library--compact' : 'ss-library--full'}`} aria-label={t(compact ? 'content.latest' : 'content.library')} aria-busy={remote?.loading}>
      {compact && (
      <div className="sh-section-head">
        <h2>{t('content.latest')}</h2>
        <Link className="ss-text-link" to="/shorts/studio/content">
          {t('common.viewAll')}
          <ArrowUpRight size={15} />
        </Link>
      </div>
      )}
      {!compact && (
        <>
          <div className="ss-status-filters ss-content-tabs" role="group" aria-label={t('content.statusFilter')}>
            {states.map((value) => (
              <button type="button" key={value} aria-pressed={status === value} onClick={() => update('status', value)}>
                {t(`content.filters.${value}`)}
                {' '}
                <span>{statusCount(value)}</span>
              </button>
            ))}
          </div>
          <div className="ss-library-tools">
            <label className="ss-search" htmlFor="studio-search">
              <Search size={17} aria-hidden="true" />
              <input id="studio-search" aria-label={t('content.search')} maxLength={100} value={search} placeholder={t('content.searchPlaceholder')} onChange={(e) => update('q', e.target.value)} />
            </label>
            <label className="ss-select ss-sort-select" htmlFor="studio-sort">
              {t('content.sortBy')}
              <select id="studio-sort" value={sort} onChange={(e) => update('sort', e.target.value)}>
                {sorts.map((value) => (
                  <option key={value} value={value} disabled={value.startsWith('views') && !completeViews}>{t(`content.sorts.${value}`)}</option>
                ))}
              </select>
            </label>
            <label className="ss-select" htmlFor="studio-content-period">
              {t('content.viewsPeriod')}
              <select id="studio-content-period" value={s.days} onChange={(e) => s.setDays(Number(e.target.value))}>{[7, 28, 90].map((days) => <option key={days} value={days}>{t('common.lastDays', { count: days })}</option>)}</select>
            </label>
          </div>
          {!paged && s.performanceError && (
          <p className="ss-inline-error" role="alert">
            {t('content.viewsUnavailable')}
            <button type="button" onClick={s.refreshPerformance}>{t('content.retryViews')}</button>
          </p>
          )}
          {viewsAvailable && !completeViews && (
          <p className="ss-measurement-note">{t('content.partialViews')}</p>
          )}
        </>
      )}
      <div className={compact ? undefined : 'ss-library-results'}>
        {remote?.error && (
        <p className="ss-inline-error" role="alert">
          {t(data ? 'content.stale' : 'content.loadFailed')}
          {' '}
          {remote.error}
          <button type="button" onClick={remote.retry}>{t('content.retryContent')}</button>
          {params.has('cursor') && <button type="button" onClick={() => update('cursor', '')}>{t('content.firstPage')}</button>}
        </p>
        )}
        {!compact && data?.index.stale && <p className="ss-measurement-note" role="status">{t('common.indexCatchingUp')}</p>}
        {remote && !data && !remote.error && <StudioSkeleton page="content" label={t('content.loading')} />}
        {(!remote || data) && (shown.length > 0 ? (
          <div className="ss-table-wrap ss-responsive-table">
            <table className="ss-content-table">
              <thead>
                <tr>
                  <th scope="col">{t('content.columns.short')}</th>
                  <th scope="col">{t('content.columns.status')}</th>
                  {!compact && (
                  <th scope="col" aria-sort={sortDirection('newest', 'oldest')}>
                    <button type="button" className="ss-sort-heading" onClick={() => update('sort', sort === 'newest' ? 'oldest' : 'newest')}>
                      {t('content.columns.date')}
                      {sort === 'newest' && <ArrowDown size={13} />}
                      {sort === 'oldest' && <ArrowUp size={13} />}
                    </button>
                  </th>
                  )}
                  <th scope="col" className="ss-number-cell" aria-sort={sortDirection('views', 'views-asc')}>
                    {compact ? t('common.views') : (
                      <button type="button" className="ss-sort-heading" disabled={!completeViews} onClick={() => update('sort', sort === 'views' ? 'views-asc' : 'views')}>
                        {t('common.views')}
                        {sort === 'views' && <ArrowDown size={13} />}
                        {sort === 'views-asc' && <ArrowUp size={13} />}
                      </button>
                    )}
                    <small className="ss-cell-note">{t('common.lastDays', { count: s.days })}</small>
                  </th>
                  <th scope="col" className="ss-number-cell" aria-sort={sortDirection('likes', 'likes-asc')}>
                    {compact ? t('common.likes') : (
                      <button type="button" className="ss-sort-heading" onClick={() => update('sort', sort === 'likes' ? 'likes-asc' : 'likes')}>
                        {t('common.likes')}
                        {sort === 'likes' && <ArrowDown size={13} />}
                        {sort === 'likes-asc' && <ArrowUp size={13} />}
                      </button>
                    )}
                    <small className="ss-cell-note">{t('content.allTime')}</small>
                  </th>
                  {!compact && <th scope="col">{t('content.columns.actions')}</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((v) => {
                  const published = publicationStatus(v);
                  const views = paged
                    ? v.periodViews
                    : s.performance?.videos[v.id]?.views ?? (completeViews ? 0 : undefined);
                  const path = `/shorts/studio/video/${encodeURIComponent(v.id)}`;
                  let visibility = feedLabel(v);
                  if (v.status === 'active') visibility = t('content.inFeed');
                  if (published === 'draft') visibility = t('content.onlyYou');
                  if (published === 'withdrawn') visibility = t('content.removed');
                  return (
                    <tr key={v.id}>
                      <td className="ss-content-identity">
                        <Link className="ss-video-title" to={path}>
                          {v.status === 'active' ? <img src={shortsMediaUrl(v.id, 'poster.jpg')} alt="" loading="lazy" /> : <span className="ss-thumbnail"><Clapperboard size={21} /></span>}
                          <span>
                            <b><bdi>{v.title}</bdi></b>
                            <small>
                              {`${topicLabel(v.topic)} · ${t('units.seconds', { value: Math.round(v.duration) })}`}
                              {!compact && v.createdAt ? <span className="ss-content-date-inline">{` · ${formatDate(v.createdAt)}`}</span> : null}
                            </small>
                          </span>
                        </Link>
                      </td>
                      <td className="ss-content-status">
                        <span className={`ss-pill ${published}`}>{t(`common.${published}`)}</span>
                        <small className="ss-cell-note">{visibility}</small>
                        {published !== 'withdrawn' && guidelinesStatus(v) === 'ineligible' && <Link className="ss-text-link" to={path}>{t('content.reviewIssue')}</Link>}
                      </td>
                      {!compact && (
                      <td className="ss-content-date">
                        {v.createdAt ? formatDate(v.createdAt) : '—'}
                        <small className="ss-cell-note">{t('content.uploaded')}</small>
                      </td>
                      )}
                      <td className="ss-content-views ss-number-cell" data-label={t('content.viewsPeriodLabel', { count: s.days })}>{viewsAvailable && views !== undefined ? formatNumber(views) : '—'}</td>
                      <td className="ss-content-likes ss-number-cell" data-label={t('content.likesAllTime')}>{formatNumber(v.likes)}</td>
                      {!compact && (
                      <td className="ss-content-actions">
                        <div>
                          <Link className="ss-text-link" aria-label={t('content.analyticsFor', { title: v.title })} to={`${path}?panel=analytics`}>
                            <BarChart3 size={15} />
                            {t('content.analytics')}
                          </Link>
                          <Link className="ss-text-link" aria-label={t('content.manageShort', { title: v.title })} to={path}>
                            {t('content.manage')}
                            <ArrowUpRight size={14} />
                          </Link>
                          {published === 'published' && <Link className="ss-text-link" aria-label={t('content.watchShort', { title: v.title })} to={`/shorts?short=${encodeURIComponent(v.id)}`}>{t('content.watch')}</Link>}
                        </div>
                      </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ss-empty">
            <Clapperboard size={30} />
            <h3>{t(`content.${empty}Title`)}</h3>
            <p>{t(`content.${empty}Text`)}</p>
            {changedPage && <button type="button" onClick={() => update('cursor', '')}>{t('content.firstPage')}</button>}
            {!changedPage && filtered && <button type="button" onClick={reset}>{t('content.clearFilters')}</button>}
            {!changedPage && !filtered && <Link className="ss-button primary" to="/shorts/studio/upload">{t('content.createFirst')}</Link>}
          </div>
        ))}
      </div>
      {!compact && paged && data && (data.total > 0 || data.previous) && (
        <div className="ss-pagination">
          <span>{t('content.showing', { shown: shown.length, total: data.total })}</span>
          <div>
            <button type="button" disabled={remote?.loading || !data.previous} onClick={() => update('cursor', data.previous!)}>{t('common.previous')}</button>
            <button type="button" disabled={remote?.loading || !data.next} onClick={() => update('cursor', data.next!)}>{t('common.next')}</button>
          </div>
        </div>
      )}
      {!compact && !paged && rows.length > 0 && (
      <div className="ss-pagination">
        <span>{t('content.range', { from: (page - 1) * PAGE_SIZE + 1, to: Math.min(page * PAGE_SIZE, rows.length), total: rows.length })}</span>
        {pageCount > 1 && (
        <div>
          <button type="button" disabled={page === 1} onClick={() => update('page', String(page - 1))}>{t('common.previous')}</button>
          <span>{`${page} / ${pageCount}`}</span>
          <button type="button" disabled={page === pageCount} onClick={() => update('page', String(page + 1))}>{t('common.next')}</button>
        </div>
        )}
      </div>
      )}
      {!compact && <p className="ss-table-note">{t('content.note')}</p>}
    </section>
  );
};
