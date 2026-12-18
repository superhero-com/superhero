/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The scrollable feed needs keyboard focus. */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import { Link } from 'react-router-dom';
import {
  Captions, ArrowDown, ArrowLeft, ArrowUp, ChevronDown, Clapperboard,
  Flag, Info, Maximize2, Pause, Play, Plus, Share2, SlidersHorizontal,
  Volume2, VolumeX, X, EyeOff, Eye, RefreshCw,
} from 'lucide-react';
import { shortsMediaUrl } from './shorts-media';
import type { ShortsQuality } from './shorts-quality';
import { useShortsQoe } from './use-shorts-qoe';
import { useShortHls } from './use-short-hls';
import { PlaybackProgress } from './shorts-playback-progress';
import { ShortsContentWarning } from './shorts-content-warning';
import { ShortsDialog } from './shorts-dialog';
import { ShortsLikeButton } from './shorts-like-button';
import { ShortsCommentButton } from './shorts-comment-button';
import { ShortsTipButton } from './shorts-tip-button';
import type { ShortTipTarget } from './shorts-tips';
import { ShortsPlaybackSettings } from './shorts-playback-settings';
import { ShortsPlayerSkeleton, ShortsVideoLoading } from './shorts-player-skeleton';
import { HiddenCreator, ShortsCreator } from './shorts-creator';
import { ShortsFollow } from './shorts-follow';
import type { useShortsSocial } from './use-shorts-social';
import { positionShorts, type useShortsPreferences } from './shorts-preferences';
import type { Short } from './types';
import { freeLikeNetworkLabel, type ShortsPricing } from './shorts-pricing';

type Props = {
  feed: Short[];
  topics: string[];
  pricing?: ShortsPricing;
  tipping?: Omit<ShortTipTarget, 'id'>;
  topic: string;
  onTopic: (topic: string) => void;
  onLike: (short: Short) => void;
  onComments?: (short: Short) => void;
  onReport: (id: string, reportId: string, reason: string, detail: string) => Promise<boolean | undefined> | void;
  personal?: ReturnType<typeof useShortsPreferences>;
  social?: ReturnType<typeof useShortsSocial>;
  onConnect?: () => unknown;
  onPlayback?: (id: string, seconds: number, token: string) => void;
  measurementSession?: string;
  onStudio: () => void;
  onUpload: () => void;
  loadError?: string;
  onRetry?: () => void;
  busy: boolean;
  suspended: boolean;
  ready: boolean;
  shared?: boolean;
  pagination?: {
    next?: string | null; loading?: boolean; error?: string; restartVersion?: number;
    more: (automatic?: boolean) => unknown; restart: () => unknown; focus: (id: string) => void;
  };
};
const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const ShortPlayer = ({
  short, active, current, warm, quality, onQuality, muted, onMute, onLike, onComments,
  barsHidden, onBarsHiddenChange,
  onDetails, onShare, busy, onPlayback, measurementSession, pricing, tipping, onConnect,
}: {
  barsHidden: boolean; onBarsHiddenChange: (hidden: boolean) => void;
  quality: ShortsQuality; onQuality: (mode: ShortsQuality) => void;
  short: Short; active: boolean; current: boolean; warm: boolean; muted: boolean; busy: boolean;
  onComments?: () => void;
  onMute: () => void; onLike: () => void; onDetails: () => void; onShare: () => void;
  onPlayback?: Props['onPlayback'];
  measurementSession?: string;
  pricing?: ShortsPricing;
  tipping?: Props['tipping']; onConnect?: Props['onConnect'];
}) => {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(true);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(short.duration);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const manuallyPaused = useRef(false);
  const playbackStarted = useRef(false);
  const progress = useRef(new PlaybackProgress(short.duration));
  const measurement = useRef({ sent: -1, day: '' });
  const playbackRef = useRef(onPlayback);
  playbackRef.current = onPlayback;
  const [captions, setCaptions] = useState(false);
  const warning = short.contentWarning || (short.moderation === 'rejected' ? 'feed-excluded' : undefined);
  const warningKey = `${short.id}:${warning}:${short.guidelines?.status}`;
  const [revealedFor, setRevealedFor] = useState('');
  const covered = !!warning && revealedFor !== warningKey;
  const measurementToken = useRef('');
  const observeQuality = useShortsQoe(video, short.id, {
    active: active && !covered,
    enabled: !!onPlayback && !!measurementSession,
    mode: quality,
    token: measurementToken,
    shouldPlay: () => active && !manuallyPaused.current,
  });
  useEffect(() => { if (!warning) setRevealedFor(''); }, [warning]);
  const measure = useCallback((final = false) => {
    if (!playbackRef.current || !playbackStarted.current || !measurementToken.current) return;
    const day = new Date().toISOString().slice(0, 10);
    if (measurement.current.day !== day) {
      measurement.current = { sent: -1, day };
      progress.current = new PlaybackProgress(short.duration);
      progress.current.resetPosition(video.current?.currentTime || 0);
    }
    const { seconds } = progress.current;
    if (measurement.current.sent < 0 || seconds - measurement.current.sent >= 2 || (final && seconds > measurement.current.sent) || seconds >= short.duration * 0.95) {
      if (measurement.current.sent === seconds) return;
      playbackRef.current(short.id, seconds, measurementToken.current);
      measurement.current.sent = seconds;
    }
  }, [short.duration, short.id]);
  const loop = useCallback(() => {
    const element = video.current;
    if (!element) return;
    progress.current.sample(element.currentTime, active && !document.hidden && !waiting);
    measure(true);
    element.currentTime = 0;
    progress.current.resetPosition(0);
    if (active && !manuallyPaused.current) element.play().catch(() => setPaused(true));
  }, [active, measure, waiting]);
  const hls = useShortHls(
    video,
    short.id,
    warm && !covered,
    () => active && !manuallyPaused.current,
    measurementSession,
    {
      quality, active, observe: observeQuality, onEnded: loop,
    },
  );
  if (hls.token) measurementToken.current = hls.token;
  const hasFailed = failed || hls.status === 'error';
  const loading = waiting || (warm && !hasFailed && (!hasFrame || hls.status !== 'ready'));
  const measured = !!onPlayback;
  useEffect(() => {
    measurement.current = { sent: -1, day: new Date().toISOString().slice(0, 10) };
    progress.current = new PlaybackProgress(short.duration);
    progress.current.resetPosition(video.current?.currentTime || 0);
    playbackStarted.current = !!video.current && !video.current.paused && active && !covered && !document.hidden;
    if (measured && active) measure();
    // A new callback or feed refresh must not reset a running measurement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured, short.id, short.duration]);
  useEffect(() => {
    const flush = () => measure(true);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => { flush(); window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', flush); };
  }, [measure]);
  useEffect(() => {
    const element = video.current;
    if (element?.textTracks[0]) element.textTracks[0].mode = captions ? 'showing' : 'hidden';
  }, [captions, covered]);
  // A pause survives a dialog, but should not stall autoplay when swiping back.
  useEffect(() => { if (!current) manuallyPaused.current = false; }, [current]);
  useEffect(() => {
    const element = video.current;
    if (!element) return undefined;
    if (active && !manuallyPaused.current) {
      element.play().catch(() => setPaused(true));
    } else element.pause();
    return () => element.pause();
  }, [active, measure, covered]);
  const toggle = useCallback(() => {
    const element = video.current;
    if (!element || hasFailed || covered) return;
    if (element.paused) {
      manuallyPaused.current = false;
      element.play().catch(() => setPaused(true));
    } else {
      manuallyPaused.current = true;
      element.pause(); setPaused(true);
      onBarsHiddenChange(false);
    }
  }, [hasFailed, covered, onBarsHiddenChange]);
  useEffect(() => {
    if (!active || covered) return undefined;
    const keydown = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest('button,a,input,select,textarea,dialog,[role="menu"],[contenteditable="true"]')) return;
      if ([' ', 'k', 'K'].includes(event.key)) { event.preventDefault(); toggle(); }
      if (['m', 'M'].includes(event.key)) { event.preventDefault(); onMute(); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [active, onMute, toggle, covered]);
  const updateTime = () => {
    const element = video.current!;
    progress.current.sample(element.currentTime, active && !element.paused && !element.seeking && !document.hidden && !waiting);
    setPosition(element.currentTime);
    if (active) measure();
  };
  const fullscreen = async () => {
    const element = video.current;
    if (!element) return;
    const frame = element.closest('.sv-frame') as HTMLElement;
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    else if (frame.requestFullscreen) await frame.requestFullscreen().catch(() => undefined);
    else (element as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
  };
  return (
    <div className={`sv-composition ${covered ? 'sv-composition--covered' : ''}`}>
      <div className="sv-frame">
        {covered ? (
          <ShortsContentWarning warning={warning!} posterUrl={shortsMediaUrl(short.id, 'poster.jpg')} onReveal={() => setRevealedFor(warningKey)} />
        ) : (
          <>
            <video
              ref={video}
              poster={shortsMediaUrl(short.id, 'poster.jpg')}
              playsInline
              crossOrigin="anonymous"
              muted={muted}
              preload={active ? 'auto' : 'metadata'}
              onPlay={() => {
                progress.current.resetPosition(video.current?.currentTime || 0);
                if (active && !document.hidden) playbackStarted.current = true;
                setPaused(false); measure();
              }}
              onPause={() => {
                progress.current.sample(video.current?.currentTime || 0, active && !document.hidden && !waiting);
                setPaused(true); measure(true);
              }}
              onEnded={loop}
              onWaiting={() => setWaiting(true)}
              onEmptied={() => { setHasFrame(false); setWaiting(false); }}
              onLoadedData={() => setHasFrame(true)}
              onCanPlay={() => { setHasFrame(true); setWaiting(false); }}
              onPlaying={(event) => {
                progress.current.resetPosition(event.currentTarget.currentTime);
                setHasFrame(true); setWaiting(false); setFailed(false);
                if (active && !event.currentTarget.paused && !manuallyPaused.current) onBarsHiddenChange(true);
              }}
              onError={() => { if (warm) { setFailed(true); setWaiting(false); } }}
              onTimeUpdate={updateTime}
              onLoadedMetadata={() => {
                setDuration(video.current?.duration || short.duration);
                setPaused(video.current?.paused ?? true);
              }}
              onSeeking={() => { progress.current.resetPosition(video.current?.currentTime || 0); }}
              onSeeked={() => { progress.current.resetPosition(video.current?.currentTime || 0); }}
            >
              <track kind="captions" src={short.captions ? shortsMediaUrl(short.id, 'captions.vtt') : undefined} srcLang={short.language || 'en'} label="Creator captions" />
            </video>
            <button type="button" className="sv-play-surface" aria-label={paused ? `Play ${short.title}` : `Pause ${short.title}`} onClick={toggle} disabled={!active || hasFailed} tabIndex={active ? 0 : -1} />
            <div className="sv-top-controls">
              <button type="button" className="sv-round" aria-label={paused ? 'Play video' : 'Pause video'} onClick={toggle} disabled={hasFailed}>
                {paused ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
              </button>
              {!!warning && (
              <button type="button" className="sv-warning-reset" onClick={() => setRevealedFor('')}>
                <EyeOff size={16} />
                {' '}
                Hide video
              </button>
              )}
              <div className="sv-control-group">
                <button type="button" className="sv-round" aria-label={muted ? 'Unmute video' : 'Mute video'} onClick={onMute} aria-pressed={!muted}>
                  {muted ? <VolumeX size={21} /> : <Volume2 size={21} />}
                </button>
                {short.captions && <button type="button" className="sv-round" aria-label="Toggle captions" aria-pressed={captions} onClick={() => setCaptions((v) => !v)}><Captions size={21} /></button>}
                <button type="button" className="sv-round sv-fullscreen" aria-label="Toggle fullscreen" onClick={fullscreen}><Maximize2 size={19} /></button>
                <ShortsPlaybackSettings
                  active={active}
                  quality={quality}
                  selection={hls.selection}
                  choices={hls.choices}
                  currentQuality={hls.currentQuality}
                  onQuality={(mode) => { if (mode === quality) hls.resetQuality(); onQuality(mode); }}
                  onResolution={hls.selectLevel}
                  onDetails={onDetails}
                />
              </div>
            </div>
            {paused && !hasFailed && !loading && <div className="sv-play-indicator" aria-hidden="true"><Play size={32} fill="currentColor" /></div>}
            {loading && !hasFailed && active && <ShortsVideoLoading buffering={hasFrame} preparing={hls.status === 'preparing'} />}
            {hasFailed && (
            <div className="sv-video-error" role="status">
              <p>This Short couldn’t load.</p>
              <button type="button" onClick={() => { setFailed(false); hls.retry(); }}>Try again</button>
            </div>
            )}
            <div className="sv-caption">
              <ShortsCreator address={short.creator} enabled={warm}>
                {current && <ShortsFollow address={short.creator} iconOnly />}
              </ShortsCreator>
              <h2><bdi>{short.title}</bdi></h2>
              <div className="sv-caption-meta">
                <span>
                  #
                  {short.topic.toLowerCase()}
                </span>
                <span title={`${short.views.toLocaleString()} ${short.views === 1 ? 'view' : 'views'}`}>
                  <Eye size={13} aria-hidden="true" />
                  {' '}
                  {new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(short.views)}
                  {' '}
                  {short.views === 1 ? 'view' : 'views'}
                </span>
                {short.synthetic && <span>AI-altered</span>}
                {short.sponsored && <span>Sponsored</span>}
              </div>
            </div>
            <div className="sv-timeline" inert={barsHidden}>
              <label className="sv-sr-only" htmlFor={`seek-${short.id}`}>
                Seek
                {short.title}
              </label>
              <input
                id={`seek-${short.id}`}
                type="range"
                min="0"
                max={duration || 1}
                step="0.1"
                value={Math.min(position, duration || 1)}
                aria-valuetext={`${time(position)} of ${time(duration)}`}
                style={{ '--progress': `${duration ? (position / duration) * 100 : 0}%` } as React.CSSProperties}
                onChange={(event) => { if (video.current) video.current.currentTime = Number(event.target.value); setPosition(Number(event.target.value)); }}
              />
              <span>
                {time(position)}
                {' '}
                /
                {' '}
                {time(duration)}
              </span>
            </div>
          </>
        )}
      </div>
      <div className="sv-actions" role="group" aria-label="Video actions">
        {!covered && <ShortsLikeButton pricing={pricing} count={short.likes} liked={short.liked} disabled={busy || short.mine} onLike={onLike} />}
        {!covered && onComments && (
        <ShortsCommentButton id={short.id} active={active} onClick={onComments} />
        )}
        {!covered && tipping && <ShortsTipButton target={{ ...tipping, id: short.id }} creator={short.creator} active={active} busy={busy} onConnect={onConnect} />}
        <div className="sv-action">
          <button type="button" className="sv-action-button" aria-label="Copy Short link" title="Share" onClick={onShare}><Share2 size={23} /></button>
        </div>
        {covered && (
        <div className="sv-action">
          <button type="button" className="sv-action-button" aria-label="Video details and report" onClick={onDetails}><Info size={24} /></button>
          <span>Details</span>
        </div>
        )}
      </div>
    </div>
  );
};

const modeLabels = { 'for-you': 'For you', following: 'Following', recent: 'Recent' };
type HideField = 'hidden' | 'blocked';
type Notice = { text: string; undo?: { field: HideField; value: string } };

export const ShortsViewer = ({
  feed: ranked, topics, topic, onTopic, onLike, onComments, onReport, onStudio, onUpload,
  loadError, onRetry, busy, suspended, ready, personal, social, onConnect, onPlayback, measurementSession, shared = false, pagination, pricing, tipping,
}: Props) => {
  const networkLabel = freeLikeNetworkLabel(pricing);
  const scroller = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState('');
  // A slide change, buffering or a dialog can pause media without a user pause.
  const [barsHidden, setBarsHidden] = useState(false);
  const [muted, setMuted] = useState(true);
  const [localQuality, setLocalQuality] = useState<ShortsQuality>('auto');
  const quality = personal?.preferences.quality || localQuality;
  const onQuality = (mode: ShortsQuality) => { setLocalQuality(mode); personal?.update({ quality: mode }); };
  const [details, setDetails] = useState<Short>();
  const [followPending, setFollowPending] = useState(false);
  const [filters, setFilters] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [manageHidden, setManageHidden] = useState(false);
  const [reporting, setReporting] = useState<{ short: Short; id: string }>();
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const prefs = personal?.preferences;
  const requestedId = new URLSearchParams(window.location.search).get('short');
  const scope = JSON.stringify([
    requestedId, topic, prefs?.mode, prefs?.language, prefs?.topics, pagination?.restartVersion,
  ]);
  const order = useRef<{ scope: string; ids: string[] } | undefined>(undefined);
  const previousIds = order.current?.scope === scope ? order.current.ids : undefined;
  const reset = !previousIds;
  const { feed, index } = positionShorts(ranked, previousIds || [], reset ? requestedId || '' : activeId, prefs?.mode);
  const unavailable = !!requestedId && ready && !feed.some((v) => v.id === requestedId);
  const [visible, setVisible] = useState(!document.hidden);
  let emptyTitle = ready ? 'No Shorts in this feed yet' : 'Finding your next Short…';
  let emptyMessage = ready ? 'Try another topic or follow creators to build your feed.' : 'Connecting to Superhero Shorts.';
  if (ready && prefs?.mode === 'following') {
    if (social?.status === 'disconnected') {
      emptyTitle = 'Your follows, together'; emptyMessage = 'Connect your wallet to see Shorts from the creators you follow on Superhero.';
    } else if (social?.status === 'loading') {
      emptyTitle = 'Loading your follows…'; emptyMessage = 'Finding Shorts from the creators you follow on Superhero.';
    } else if (social?.status === 'error') {
      emptyTitle = 'Couldn’t load your follows'; emptyMessage = 'Your follows are safe. Try again when the connection is available.';
    }
  }
  if (unavailable) { emptyTitle = 'This Short is unavailable'; emptyMessage = 'It may have been withdrawn or is not published yet.'; }
  if (pagination?.error && !feed.length) { emptyTitle = 'Couldn’t load Shorts'; emptyMessage = pagination.error; }
  if (loadError) { emptyTitle = 'Couldn’t load Shorts'; emptyMessage = loadError; }
  let pageAction = pagination?.error ? 'Try again' : 'More Shorts';
  if (pagination?.loading) pageAction = 'Loading more Shorts…';
  let why = details && prefs?.topics.includes(details.topic) ? `It matches your interest in ${details.topic}.` : 'Selected using recent watch time, completion, freshness and creator variety. Payments never affect selection.';
  if (prefs?.mode === 'following') why = 'You follow this creator on Superhero.';
  if (prefs?.mode === 'recent') why = 'Recent shows the newest Shorts first across all topics.';
  if (shared) why = 'You opened a direct link to this video. Availability by link does not mean it is eligible for the feed.';
  const windowStart = Math.max(0, index - 2);
  const windowEnd = Math.min(feed.length, index + 3);
  const nextWarm = feed.findIndex((short, i) => i > index && i < windowEnd
    && !short.contentWarning && short.moderation !== 'rejected');
  useEffect(() => { pagination?.focus(feed[index]?.id || ''); }, [pagination, feed, index]);
  useEffect(() => {
    if (pagination?.next && !pagination.loading && !pagination.error && !suspended && visible
      && index >= feed.length - 3) pagination.more(true);
  }, [pagination, index, feed.length, suspended, visible]);
  useLayoutEffect(() => {
    const ids = feed.map((item) => item.id);
    const selected = ids[index] || '';
    const previousIndex = order.current?.ids.indexOf(selected);
    order.current = ids.length ? { scope, ids } : undefined;
    if (activeId !== selected) setActiveId(selected);
    // Avoid interrupting an in-progress swipe on an append or count update.
    const root = scroller.current;
    if (root && selected && (reset || previousIndex !== index)) {
      root.scrollTo({ top: index * root.clientHeight, behavior: 'instant' });
    }
  }, [activeId, feed, index, reset, scope]);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(undefined), notice.undo ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  const navigate = useCallback((next: number) => {
    if (!scroller.current || next < 0 || next >= feed.length) return;
    scroller.current.scrollTo({
      top: next * scroller.current.clientHeight,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [feed.length]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || suspended || details || filters || reporting || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest('input,select,textarea,dialog,[role="menu"],[contenteditable="true"]')) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); navigate(index + (event.key === 'ArrowDown' ? 1 : -1));
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [index, navigate, suspended, details, filters, reporting]);
  const hide = (field: HideField, value: string) => {
    if (!personal || !prefs) return;
    setDetails(undefined);
    if (prefs[field].includes(value)) return;
    personal.update({ [field]: [...prefs[field], value].slice(-1000) });
    setNotice({ text: field === 'hidden' ? 'Short hidden from your feed.' : 'Creator hidden from your feed.', undo: { field, value } });
  };
  const undo = notice?.undo;
  const share = async (short: Short) => {
    const url = new URL(window.location.href);
    url.searchParams.set('short', short.id);
    try { await navigator.clipboard.writeText(url.href); setNotice({ text: 'Link copied.' }); } catch { setNotice({ text: 'Your browser could not copy the link.' }); }
  };
  return (
    <div className="sv-viewer">
      <header className="sv-toolbar" inert={barsHidden && feed.length > 0 && !unavailable}>
        <div className="sv-toolbar-title">
          <Link to="/" aria-label="Back to Superhero" className="sv-back"><ArrowLeft size={21} /></Link>
          <Clapperboard size={23} />
          <h1>Shorts</h1>
          {networkLabel && <span className="sv-testnet">{networkLabel}</span>}
        </div>
        {shared ? <Link className="sv-discover" to="/shorts">Back to feed</Link> : (
          <button type="button" className="sv-discover" onClick={() => setFilters(true)}>
            <span>
              {topic !== 'All' && prefs?.mode !== 'recent' ? topic : modeLabels[prefs?.mode || 'for-you']}
            </span>
            <ChevronDown size={15} />
          </button>
        )}
        <div className="sv-toolbar-actions">
          {pagination && <button type="button" aria-label="Refresh Shorts feed" title="Refresh Shorts feed" onClick={() => pagination.restart()} disabled={pagination.loading}><RefreshCw size={18} /></button>}
          <button type="button" className="sv-studio-link" onClick={onStudio}>Creator studio</button>
          <button type="button" className="sv-upload" onClick={onUpload} aria-label="Upload a Short">
            <Plus size={19} />
            <span>Create</span>
          </button>
        </div>
      </header>
      <div className="sv-stage">
        {/* A scrollable region must be focusable for keyboard navigation. */}
        <div
          className="sv-scroll"
          ref={scroller}
          onScroll={(event) => {
            const root = event.currentTarget;
            if (!root.clientHeight) return;
            const next = Math.max(0, Math.min(feed.length - 1, Math.round(root.scrollTop / root.clientHeight)));
            setActiveId(feed[next]?.id || '');
          }}
          role="region"
          aria-label="Shorts video feed"
          tabIndex={0}
        >
          {!unavailable && windowStart > 0 && <div aria-hidden="true" style={{ height: `${windowStart * 100}%` }} />}
          {!unavailable && feed.slice(windowStart, windowEnd).map((short, offset) => {
            const i = windowStart + offset;
            return (
              <article key={short.id} className="sv-slide" data-short-id={short.id} aria-label={`Short ${i + 1} of ${feed.length}: ${short.title}`} inert={i !== index}>
                <ShortPlayer
                  tipping={tipping}
                  onConnect={onConnect}
                  pricing={pricing}
                  short={short}
                  current={i === index}
                  barsHidden={barsHidden}
                  onBarsHiddenChange={setBarsHidden}
                  active={i === index && !suspended && !details && !filters && !reporting && visible}
                  warm={visible && (i === index || (quality !== 'data-saver' && i === nextWarm))}
                  quality={quality}
                  onQuality={onQuality}
                  muted={muted}
                  onMute={() => setMuted((value) => !value)}
                  busy={busy}
                  onLike={() => onLike(short)}
                  onComments={onComments ? () => onComments(short) : undefined}
                  onPlayback={onPlayback}
                  measurementSession={measurementSession}
                  onDetails={() => setDetails(short)}
                  onShare={() => share(short)}
                />
              </article>
            );
          })}
          {!unavailable && windowEnd < feed.length && <div aria-hidden="true" style={{ height: `${(feed.length - windowEnd) * 100}%` }} />}
          {!feed.length && !ready && !pagination?.error && !loadError ? <ShortsPlayerSkeleton /> : (!feed.length || unavailable) && (
            <div className="sv-empty">
              <Clapperboard size={38} />
              <h2>{emptyTitle}</h2>
              <p>{emptyMessage}</p>
              {loadError && <button type="button" onClick={onRetry}>Try again</button>}
              {ready && prefs?.mode === 'following' && social?.status === 'disconnected' && <button type="button" onClick={onConnect}>Connect wallet</button>}
              {ready && prefs?.mode === 'following' && social?.status === 'error' && <button type="button" onClick={social.retry}>Try again</button>}
              {ready && <button type="button" onClick={() => setFilters(true)}>Adjust my feed</button>}
              {unavailable && <Link to="/shorts">Back to Shorts</Link>}
              {pagination && (pagination.next || pagination.error) && <button type="button" disabled={pagination.loading} onClick={() => (pagination.next ? pagination.more() : pagination.restart())}>{pageAction}</button>}
            </div>
          )}
        </div>
        {pagination && feed.length > 0 && index === feed.length - 1 && (pagination.next || pagination.error || pagination.loading) && (
          <div className="sv-page-status">
            {pagination.error && <span role="status">{pagination.error}</span>}
            <button type="button" disabled={pagination.loading} onClick={() => (pagination.next ? pagination.more() : pagination.restart())}>
              {pageAction}
            </button>
          </div>
        )}
        {feed.length > 1 && !unavailable && (
        <div className="sv-navigation">
          <button type="button" aria-label="Previous Short" onClick={() => navigate(index - 1)} disabled={index === 0}><ArrowUp size={24} /></button>
          <span aria-live="polite">
            {index + 1}
            {' '}
            /
            {' '}
            {feed.length}
          </span>
          <button type="button" aria-label="Next Short" onClick={() => navigate(index + 1)} disabled={index === feed.length - 1}><ArrowDown size={24} /></button>
        </div>
        )}
        {!shared && feed.length > 0 && (
        <div className="sv-scroll-hint">
          Scroll to discover
          <ArrowDown size={12} />
        </div>
        )}
      </div>
      {notice && (
      <div className="sv-toast" role="status">
        <span>{notice.text}</span>
        {undo && personal && prefs && (
          <button
            type="button"
            onClick={() => {
              personal.update({
                [undo.field]: prefs[undo.field].filter((item) => item !== undo.value),
              });
              setNotice(undefined);
            }}
          >
            Undo
          </button>
        )}
        <button type="button" aria-label="Dismiss notification" onClick={() => setNotice(undefined)}><X size={17} /></button>
      </div>
      )}
      {filters && (
        <ShortsDialog label="Discover Shorts" busy={false} onClose={() => setFilters(false)}>
          <section className="sh-modal sv-details">
            <button type="button" className="sh-close" aria-label="Close topics" onClick={() => setFilters(false)}><X size={20} /></button>
            <SlidersHorizontal size={24} />
            <h2>Make it your feed</h2>
            {prefs?.mode === 'recent' ? <p>All topics, newest first. Switch to For you or Following to prioritize a topic.</p> : (
              <>
                <p>Choose a topic to see matching videos first.</p>
                <div className="sv-topic-grid">{topics.map((value) => <button type="button" key={value} className={topic === value ? 'selected' : ''} aria-pressed={topic === value} onClick={() => { onTopic(value); setFilters(false); }}>{value === 'All' ? 'All topics' : value}</button>)}</div>
                <small>Creators choose topics and reviewers check them.</small>
              </>
            )}
            {personal && prefs && (
            <div className="sv-preferences">
              <h3>Your feed</h3>
              <div className="sv-topic-grid">{(['for-you', 'following', 'recent'] as const).map((mode) => <button key={mode} type="button" aria-pressed={prefs.mode === mode} className={prefs.mode === mode ? 'selected' : ''} onClick={() => { personal.update({ mode }); onTopic('All'); }}>{modeLabels[mode]}</button>)}</div>
              <h3>Interests for “For you”</h3>
              <div className="sv-topic-grid">{topics.filter((t) => t !== 'All').map((value) => <button type="button" key={value} aria-pressed={prefs.topics.includes(value)} className={prefs.topics.includes(value) ? 'selected' : ''} onClick={() => personal.toggle('topics', value)}>{value}</button>)}</div>
              <label htmlFor="viewer-language">
                Language
                <select id="viewer-language" value={prefs.language} onChange={(e) => personal.update({ language: e.target.value })}>{[['all', 'All languages'], ['und', 'Unspecified'], ['en', 'English'], ['ar', 'Arabic'], ['fr', 'French'], ['es', 'Spanish'], ['de', 'German'], ['zh', 'Chinese']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              </label>
              <p>Follows sync with your Superhero profile. Interests and hidden creators stay in this browser. Payments never boost ranking.</p>
              <button
                type="button"
                onClick={() => {
                  personal.update({
                    topics: [], hidden: [], blocked: [], language: 'all', mode: 'for-you',
                  }); onTopic('All');
                }}
              >
                Reset feed preferences
              </button>
              {!!prefs.blocked.length && (
              <details open={manageHidden} onToggle={(e) => setManageHidden(e.currentTarget.open)}>
                <summary>
                  Hidden creators (
                  {prefs.blocked.length}
                  )
                </summary>
                {manageHidden && prefs.blocked.map((address) => (
                  <div key={address}>
                    <HiddenCreator address={address} />
                    <button type="button" onClick={() => personal.update({ blocked: prefs.blocked.filter((a) => a !== address) })}>Show again</button>
                  </div>
                ))}
              </details>
              )}
            </div>
            )}
          </section>
        </ShortsDialog>
      )}
      {details && (
        <ShortsDialog label="Short details" busy={busy || followPending} suspended={followPending} onClose={() => setDetails(undefined)}>
          <section className="sh-modal sv-details">
            <button type="button" className="sh-close" aria-label="Close details" onClick={() => setDetails(undefined)} disabled={busy}><X size={20} /></button>
            <span className="sh-eyebrow">ABOUT THIS SHORT</span>
            <h2><bdi>{details.title}</bdi></h2>
            <ShortsCreator address={details.creator} />
            <ShortsFollow key={details.creator} address={details.creator} onWalletPending={setFollowPending} />
            {details.description && <p>{details.description}</p>}
            <dl>
              <dt>Topic</dt>
              <dd>{details.topic}</dd>
              <dt>Likes</dt>
              <dd>{details.likes}</dd>
              <dt>Views</dt>
              <dd>{`${details.views.toLocaleString()} (at least 2 seconds watched)`}</dd>
            </dl>
            <p>{networkLabel ? 'Likes are free. Superhero covers the network fee.' : 'Likes are temporarily unavailable.'}</p>
            <details>
              <summary>IPFS content identifier</summary>
              <code>{details.cid}</code>
            </details>
            {personal && prefs && (
            <>
              <p>
                <strong>Why this Short?</strong>
                {' '}
                {why}
              </p>
              <div className="sv-topic-grid">
                <button type="button" onClick={() => { hide('hidden', details.id); }}>Not interested</button>
                <button type="button" onClick={() => { hide('blocked', details.creator); }}>Hide creator</button>
              </div>
            </>
            )}
            <button type="button" className="sv-report" disabled={busy} onClick={() => { setReporting({ short: details, id: crypto.randomUUID() }); setReason(''); setDetail(''); setDetails(undefined); }}>
              <Flag size={17} />
              Report this Short
            </button>
          </section>
        </ShortsDialog>
      )}
      {reporting && (
      <ShortsDialog label="Report Short" busy={busy} onClose={() => setReporting(undefined)}>
        <form className="sh-modal sv-details" onSubmit={async (e) => { e.preventDefault(); if (!reason || busy) return; const sent = await onReport(reporting.short.id, reporting.id, reason, detail); if (sent) setReporting(undefined); }}>
          <button type="button" className="sh-close" aria-label="Close report" disabled={busy} onClick={() => setReporting(undefined)}><X size={20} /></button>
          <h2>Report this Short</h2>
          <p><bdi>{reporting.short.title}</bdi></p>
          <label htmlFor="short-report-reason">
            Reason
            <select id="short-report-reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
              <option disabled value="">Choose a reason</option>
              {['Safety', 'Harassment', 'Copyright', 'Spam', 'Other'].map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          <label htmlFor="short-report-detail">
            Additional details
            <textarea id="short-report-detail" value={detail} maxLength={1000} rows={4} onChange={(e) => setDetail(e.target.value)} />
          </label>
          <p>No wallet or payment is required. Reports go to the official app’s operator for review.</p>
          <div className="sv-report-actions">
            <button type="button" disabled={busy} onClick={() => setReporting(undefined)}>Cancel</button>
            <button type="submit" className="primary" disabled={busy || !reason}>Submit report</button>
          </div>
        </form>
      </ShortsDialog>
      )}
    </div>
  );
};
