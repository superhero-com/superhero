import {
  Add, Calendar, Chart, Feed, House, Paper, Reel,
} from '@/components/layout/app-header/InkIcons';
import { CreateMenu } from '@/components/layout/app-header/CreateMenu';
import { HeaderLogo } from '@/icons';
import { WalletButton } from '@/components/WalletButton';
import HeaderWalletButton from '@/components/layout/app-header/HeaderWalletButton';
import { useLayoutEffect, useState } from 'react';
import {
  Link, Navigate, NavLink, useSearchParams,
} from 'react-router-dom';
import {
  ArrowLeft, ArrowUpRight, Clapperboard, Plus, RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ShortPoster } from './ShortPoster';
import { StudioContent as Content } from './shorts-studio-content';
import { ShortsUpload } from './shorts-upload';
import { StudioAnalytics as Analytics } from './shorts-studio-analytics';
import type { useShorts } from './use-shorts';
import type { VisualSafety } from './types';
import { ShortsJourney } from './shorts-journey';
import { StudioSkeleton } from './shorts-studio-skeleton';
import {
  ShortsGuidelines, guidelinesStatus, publicationStatus,
} from './shorts-guidelines';
import {
  formatDate, formatDecimal, formatNumber, languageLabel, topicLabel,
} from './shorts-format';
import './shorts-studio.css';
import './studio-edition.css';

type State = ReturnType<typeof useShorts>;
const DataError = ({ message, retry }: { message: string; retry: () => void }) => {
  const { t } = useTranslation('shorts');
  return (
    <div className="ss-panel ss-data-error" role="alert">
      <div>
        <h2>{t('studio.sectionFailed')}</h2>
        <p>{message}</p>
      </div>
      <button type="button" onClick={retry}>{t('common.tryAgain')}</button>
    </div>
  );
};
const score = (value: number) => (
  formatNumber(value * 100, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
);
const topicList = (labels: { topic: string }[]) => labels.map((label) => topicLabel(label.topic)).join(', ');
const SafetyReceipt = ({
  safety, busy, retry,
}: { safety?: VisualSafety; busy: boolean; retry: () => void }) => {
  const { t } = useTranslation('shorts');
  return (
    <section className="ss-safety">
      <h3>{t('review.safety.title')}</h3>
      <span className={`ss-pill ${safety?.status || 'pending'}`}>{t(`review.safety.status.${safety?.status || 'error'}`)}</span>
      <p>{safety?.reason || t('review.safety.notScanned')}</p>
      {safety?.frameCount && <p>{t('review.safety.summary', { count: safety.frameCount, sampling: safety.sampling, score: score(safety.maxNsfwScore || 0) })}</p>}
      {!!safety?.labels?.length && <p>{t('review.safety.suggestions', { topics: topicList(safety.labels) })}</p>}
      <small>{t('review.safety.note')}</small>
      <div className="ss-action-row"><button type="button" disabled={busy} onClick={retry}>{t('review.safety.rescan')}</button></div>
      {!!safety?.frames?.length && (
      <details>
        <summary>{t('review.safety.evidence', { number: safety.frameCount })}</summary>
        <div className="ss-frame-evidence ss-table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('review.safety.time')}</th>
                <th>{t('review.safety.score')}</th>
                <th>{t('review.safety.labels')}</th>
              </tr>
            </thead>
            <tbody>
              {safety.frames.filter((frame, index, all) => all.findIndex((other) => (
                other.at === frame.at && other.sha256 === frame.sha256
              )) === index).map((frame) => (
                <tr key={`${frame.at}-${frame.sha256}`}>
                  <td>{t('units.seconds', { value: formatNumber(frame.at, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}</td>
                  <td>{`${score(frame.nsfwScore)}%`}</td>
                  <td>{topicList(frame.labels)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>{t('review.safety.policy', { policy: safety.policy })}</p>
        <code className="sh-address">{safety.evidenceHash}</code>
      </details>
      )}
    </section>
  );
};
const NextSteps = ({ s }: { s: State }) => {
  const { t } = useTranslation('shorts');
  const videos = s.dashboard!.shorts;
  const drafts = s.dashboard!.library?.draft ?? videos.filter((v) => publicationStatus(v) === 'draft').length;
  const restrictedVideos = videos.filter((v) => publicationStatus(v) !== 'withdrawn' && guidelinesStatus(v) === 'ineligible');
  const restricted = s.dashboard!.library?.restricted ?? restrictedVideos.length;
  const firstRestricted = s.dashboard!.library?.firstRestricted ?? restrictedVideos[0]?.id;
  return (
    <section className="ss-panel ss-next-steps">
      <h2>{t('studio.nextSteps')}</h2>
      {drafts > 0 && (
      <Link to="/shorts/studio/content?status=draft">
        <Clapperboard size={19} />
        <span>
          <b>{t('studio.drafts', { count: drafts })}</b>
          <small>{t('studio.draftsText')}</small>
        </span>
        <ArrowUpRight size={16} />
      </Link>
      )}
      {restricted > 0 && firstRestricted && (
      <Link to={`/shorts/studio/video/${encodeURIComponent(firstRestricted!)}`}>
        <ShieldCheck size={19} />
        <span>
          <b>{t('studio.restricted', { count: restricted })}</b>
          <small>{t('studio.restrictedText')}</small>
        </span>
        <ArrowUpRight size={16} />
      </Link>
      )}
      <Link to="/shorts/studio/upload">
        <Plus size={19} />
        <span>
          <b>{t((s.dashboard!.library?.all ?? videos.length) ? 'studio.createNext' : 'studio.createFirst')}</b>
          <small>{t('studio.createText')}</small>
        </span>
        <ArrowUpRight size={16} />
      </Link>
    </section>
  );
};
const VideoDetail = ({ s }: { s: State }) => {
  const { t } = useTranslation('shorts');
  const [appeal, setAppeal] = useState('');
  const [params] = useSearchParams();
  const panel = params.get('panel') === 'analytics' ? 'analytics' : 'details';
  const remote = s.config?.studioPaging ? s.studioVideo : undefined;
  const video = remote ? remote.data?.video : s.dashboard?.shorts.find((v) => v.id === s.videoId);
  if (remote?.error) return <DataError message={remote.error} retry={remote.retry} />;
  if (!video && (remote?.loading || s.busy || !s.dashboard)) return <StudioSkeleton page="video" label={t('video.loading')} />;
  if (!video) return <div className="ss-panel">{t('video.notYours')}</div>;
  return (
    <>
      <Link className="ss-text-link" to="/shorts/studio/content">{t('video.allContent')}</Link>
      <div className="ss-video-context">
        {video.status === 'active' ? <ShortPoster video={video} /> : <span className="ss-thumbnail"><Clapperboard size={22} /></span>}
        <div>
          <h2><bdi>{video.title}</bdi></h2>
          <small>{`${topicLabel(video.topic)} · ${t('video.duration', { value: formatDecimal(video.duration) })}`}</small>
        </div>
        <span className={`ss-pill ${publicationStatus(video)}`}>{t(`common.${publicationStatus(video)}`)}</span>
      </div>
      <nav className="ss-section-tabs ss-video-tabs" aria-label={t('video.sections')}>
        {['details', 'analytics'].map((value) => <Link key={value} to={{ search: `?panel=${value}` }} aria-current={panel === value ? 'page' : undefined}>{t(`video.tabs.${value}`)}</Link>)}
      </nav>
      {panel === 'details' && (
      <>
        <ShortsJourney video={video} busy={s.busy} publish={() => s.publish(video.id)} />
        <section className="ss-panel ss-video-detail">
          <div>
            <h2>{t('video.title')}</h2>
            <p>{video.description || t('video.noDescription')}</p>
            <p>
              {[
                topicLabel(video.topic),
                languageLabel(video.language),
                t('video.duration', { value: formatDecimal(video.duration) }),
                t('units.megabytes', { value: formatDecimal(video.bytes / 1e6) }),
              ].join(' · ')}
            </p>
            <ShortsGuidelines video={video} />
            <div className="ss-action-row">
              <button type="button" disabled={s.busy} onClick={() => s.reviewClip(video.id)}>{t('video.loadPreview')}</button>
            </div>
            <details>
              <summary>{t('video.storage')}</summary>
              <p>{t('video.cid')}</p>
              <code>{video.cid}</code>
            </details>
            <small>{t('video.cidNote')}</small>
          </div>
          {s.preview?.id === video.id && <video src={s.preview.url} controls playsInline className="ss-upload-preview"><track kind="captions" /></video>}
        </section>
        {guidelinesStatus(video) === 'ineligible' && (
        <section className="ss-panel">
          <h2>{t('video.appealTitle')}</h2>
          {video.appeal?.status === 'pending' ? (
            <p>{t('video.appealPending', { message: video.appeal.message })}</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); s.appeal(video.id, appeal); }}>
              <label htmlFor="short-appeal">
                {t('video.appealLabel')}
                <textarea id="short-appeal" value={appeal} minLength={10} maxLength={1000} required onChange={(e) => setAppeal(e.target.value)} />
              </label>
              <button type="submit" disabled={s.busy} className="primary">{t('video.appealSubmit')}</button>
            </form>
          )}
        </section>
        )}
      </>
      )}
      {panel === 'analytics' && <Analytics s={s} />}
    </>
  );
};
const ReviewQueue = ({ s }: { s: State }) => {
  const { t } = useTranslation('shorts');
  const status = (value: string) => t(`review.status.${value}`, { defaultValue: value });
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [reviewTopics, setReviewTopics] = useState<Record<string, string>>({});
  const [visualConfirmed, setVisualConfirmed] = useState<Record<string, boolean>>({});
  return (
    <section className="ss-panel">
      <h2>{t('review.title')}</h2>
      <p>{t('review.text')}</p>
      {s.review.map((v) => (
        <article className="ss-review-item" key={v.id}>
          <span className={`ss-pill ${v.moderation}`}>{status(v.moderation)}</span>
          <h3><bdi>{v.title}</bdi></h3>
          <p>{`${topicLabel(v.topic)} · ${t('review.reports', { count: v.reports })}`}</p>
          <p>{v.classification?.reason}</p>
          <SafetyReceipt safety={v.safety} busy={s.busy} retry={() => s.rescan(v.id)} />
          <p>
            {[
              v.description,
              languageLabel(v.language),
              t(v.synthetic ? 'review.aiMedia' : 'review.noAi'),
              t(v.sponsored ? 'common.sponsored' : 'review.noSponsorship'),
            ].join(' · ')}
          </p>
          <label htmlFor={`review-topic-${v.id}`}>
            {t('review.topic')}
            <select id={`review-topic-${v.id}`} value={reviewTopics[v.id] || v.reviewedTopic || v.topic} onChange={(event) => setReviewTopics({ ...reviewTopics, [v.id]: event.target.value })}>{s.config?.topics.filter((topic) => topic !== 'All').map((topic) => <option key={topic} value={topic}>{topicLabel(topic)}</option>)}</select>
          </label>
          {v.reviewHistory?.length ? (
            <details>
              <summary>{t('review.history', { number: v.reviewHistory.length })}</summary>
              {v.reviewHistory.map((r) => (
                <p key={`${r.at}-${r.operator}-${r.approved}`}>
                  {`${formatDate(r.at)} · ${t(r.approved ? 'review.approved' : 'review.restricted')} · ${topicLabel(r.topic)}: ${r.reason}`}
                  <span className="sh-address">{r.operator}</span>
                </p>
              ))}
            </details>
          ) : null}
          {v.reportDetails?.map((r) => (
            <p key={r.id}>
              <b>
                {t(`report.reasons.${r.reason}`, { defaultValue: r.reason })}
                :
              </b>
              {' '}
              {r.detail || t('review.noDetails')}
            </p>
          ))}
          {v.appeal && (
          <div className="sh-notice">{t('review.appeal', { status: status(v.appeal.status), message: v.appeal.message })}</div>
          )}
          <button type="button" disabled={s.busy} onClick={() => s.reviewClip(v.id)}>{t('video.loadPreview')}</button>
          {s.preview?.id === v.id && <video className="ss-upload-preview" src={s.preview.url} controls playsInline><track kind="captions" /></video>}
          <label htmlFor={`reason-${v.id}`}>
            {t('review.reason')}
            <textarea id={`reason-${v.id}`} maxLength={1000} value={reasons[v.id] || ''} onChange={(e) => setReasons({ ...reasons, [v.id]: e.target.value })} />
          </label>
          <div className="ss-action-row">
            {v.safety?.status === 'review' && (
            <label htmlFor={`visual-${v.id}`}>
              <input id={`visual-${v.id}`} type="checkbox" checked={!!visualConfirmed[v.id]} onChange={(event) => setVisualConfirmed({ ...visualConfirmed, [v.id]: event.target.checked })} />
              {' '}
              {t('review.confirmVisual')}
            </label>
            )}
            <button type="button" className="primary" disabled={s.busy || !reasons[v.id]?.trim() || !v.safety || ['error', 'blocked'].includes(v.safety.status) || (v.safety.status === 'review' && !visualConfirmed[v.id])} onClick={() => s.moderate(v.id, true, reasons[v.id], reviewTopics[v.id] || v.reviewedTopic || v.topic, visualConfirmed[v.id])}>{t('review.approve')}</button>
            <button type="button" disabled={s.busy || !reasons[v.id]?.trim()} onClick={() => s.moderate(v.id, false, reasons[v.id], reviewTopics[v.id] || v.reviewedTopic || v.topic)}>{t('review.restrict')}</button>
          </div>
        </article>
      ))}
    </section>
  );
};
const formats = [
  {
    target: '/shorts/studio/upload', type: 'short', icon: Reel, art: 'concert',
  },
  {
    target: '/?post=new', type: 'post', icon: Feed, art: 'signal',
  },
  {
    target: '/articles/new', type: 'article', icon: Paper, art: 'writer',
  },
] as const;

const StudioFormats = () => {
  const { t } = useTranslation('shorts');
  return (
    <nav className="studio-formats" aria-label={t('common:comic.create')}>
      {formats.map(({
        target, type, icon: Icon, art,
      }) => (
        <Link key={type} to={target}>
          <img src={`/manifesto/${art}.webp`} alt="" />
          <div>
            <strong>
              <Icon size={21} aria-hidden />
              {t(`common:welcome.${type}`)}
            </strong>
            <span>{t(`studio.${type}Hint`)}</span>
          </div>
          <ArrowUpRight size={18} aria-hidden />
        </Link>
      ))}
    </nav>
  );
};

const pages = ['overview', 'content', 'analytics', 'upload', 'video', 'review'];
export const ShortsStudio = ({ s }: { s: State }) => {
  const { t } = useTranslation('shorts');
  const { t: tSocial } = useTranslation('social');
  const page = s.section;
  const [params] = useSearchParams();
  useLayoutEffect(() => {
    if (window.scrollY || window.scrollX) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [page, s.videoId]);
  const accessError = s.configError || (s.actor && !s.authenticated ? s.releaseError : '');
  const signInLabel = t(s.creatorConnectionError ? 'common.tryAgain' : 'studio.open');
  const loading = page !== 'upload' && !accessError && (s.restoringCreatorSession || (s.authenticated && !s.dashboard && !s.dashboardError));
  const index = page === 'video' && s.config?.studioPaging ? s.studioVideo.data?.index : s.dashboard?.index;
  if (page === 'revenue') return <Navigate to="/shorts/studio" replace />;
  const known = pages.includes(page);
  const overview = page === 'overview';
  const welcome = page === 'content' ? 'welcomeContent' : 'welcome';
  const prompt = page === 'analytics' ? 'analytics' : welcome;
  const title = page === 'video' && params.get('panel') === 'analytics' ? 'videoAnalytics' : page;
  return (
    <div className={`ss-layout ss-page-${page}`}>
      <aside className="ss-sidebar">
        <Link to="/" className="ss-brand" aria-label={t('viewer.backToSuperhero')}>
          <HeaderLogo className="ss-logo" aria-hidden="true" />
        </Link>
        <Link className="ss-back" to="/shorts">
          <ArrowLeft size={16} />
          {' '}
          {t('common.backToShorts')}
        </Link>
        <nav aria-label={t('studio.nav')}>
          {[
            ['', 'studio.titles.overview', House],
            ['/content', 'studio.titles.content', Reel],
            ['/analytics', 'studio.titles.analytics', Chart],
            ['/upload', 'common.createShort', Add],
            ...(s.isOperator ? [['/review', 'studio.titles.moderation', ShieldCheck]] : []),
          ].map(([path, label, Icon]) => {
            const Glyph = Icon as typeof Reel;
            return (
              <NavLink key={String(path)} onClick={s.clearMessage} end to={`/shorts/studio${path}`} className={({ isActive }) => (isActive || (path === '/content' && page === 'video') ? 'selected' : '')}>
                <Glyph size={19} aria-hidden />
                {t(String(label))}
              </NavLink>
            );
          })}
          <Link to="/articles/new">
            <Paper size={19} aria-hidden />
            {tSocial('articles.editor.studioLink')}
          </Link>
          <Link to="/calendar">
            <Calendar size={19} aria-hidden />
            {t('common:nav.calendar')}
          </Link>
          <div className="studio-mobile-create"><CreateMenu compact /></div>
        </nav>
        <section className="ss-sidebar-account" aria-label={t('studio.walletLabel')}>
          <HeaderWalletButton />
        </section>
      </aside>
      <main className="ss-main">
        {page !== 'upload' && (
        <header className="ss-header">
          <div className="studio-copy">
            {!overview && <Link to="/shorts/studio">{t('studio.nav')}</Link>}
            <h1>{t(known && !overview ? `studio.titles.${title}` : 'studio.nav')}</h1>
            {overview && <p>{t(s.authenticated ? 'studio.dashboardHint' : 'studio.intro')}</p>}
          </div>
          <div className="ss-header-actions">
            {(page === 'content' || (overview && s.authenticated)) && (
            <Link className="ss-button primary" to="/shorts/studio/upload">
              <Plus size={17} />
              {t('common.createShort')}
            </Link>
            )}
            {(s.authenticated || s.restoringCreatorSession) && (
            <button type="button" className="ss-refresh" disabled={s.busy || loading} onClick={s.refreshNow} aria-label={t('studio.refresh')} title={t('studio.refresh')}>
              <RefreshCw size={19} aria-hidden="true" />
            </button>
            )}
          </div>
        </header>
        )}
        {overview && !s.authenticated && !s.restoringCreatorSession && <StudioFormats />}
        {accessError && (
        <div className="ss-panel ss-data-error" role="alert">
          <div>
            <h2>{t('studio.unavailable')}</h2>
            <p>{accessError}</p>
          </div>
          <button type="button" disabled={s.busy} onClick={s.refreshNow}>{t('common.tryAgain')}</button>
        </div>
        )}
        {!accessError && !s.authenticated && !s.restoringCreatorSession && page !== 'upload' ? (
          <div className="ss-welcome ss-panel">
            <Chart size={28} aria-hidden />
            <div>
              <h2>{t(`studio.${prompt}Title`)}</h2>
              <p>{t(`studio.${prompt}Text`)}</p>
            </div>
            {s.actor ? (
              <>
                {s.config?.creatorAccess === 'signed-session' && <p className="ss-access-note">{t('studio.signInNote')}</p>}
                {s.creatorConnectionError && <small role="alert">{s.creatorConnectionError}</small>}
                <button type="button" className="primary" disabled={s.busy} onClick={s.signIn}>{s.walletPending ? t('studio.waitingForWallet') : signInLabel}</button>
              </>
            ) : <WalletButton disabled={s.busy} onClick={s.signIn}>{t('common.connectWallet')}</WalletButton>}
          </div>
        ) : null}
        {s.authenticated && s.dashboardError && !accessError && page !== 'upload' && <DataError message={s.dashboardError} retry={s.refreshNow} />}
        {s.authenticated && index?.stale && page !== 'upload' && page !== 'content' && <p className="ss-measurement-note" role="status">{t('common.indexCatchingUp')}</p>}
        {loading && <StudioSkeleton page={page} label={t(s.restoringCreatorSession ? 'studio.opening' : 'studio.loading')} />}
        {page === 'upload' && <ShortsUpload key={s.uploadEpoch} s={s} />}
        {s.authenticated && s.dashboard && !loading && (
          <>
            {page === 'overview' && (
            <>
              <Analytics s={s} compact />
              <div className="ss-overview-grid">
                <Content s={s} compact />
                <NextSteps s={s} />
              </div>
            </>
            )}
            {page === 'content' && <Content s={s} />}
            {page === 'analytics' && <Analytics s={s} />}
            {page === 'video' && <VideoDetail s={s} />}
            {page === 'review' && (s.isOperator ? <ReviewQueue s={s} /> : <p>{t('studio.operatorOnly')}</p>)}
            {!known && (
            <div className="ss-panel">
              <h2>{t('studio.notFound')}</h2>
              <Link to="/shorts/studio">{t('studio.returnToOverview')}</Link>
            </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};
