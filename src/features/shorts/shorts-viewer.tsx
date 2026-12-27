import { Chart, Reel } from '@/components/layout/app-header/InkIcons';
import { WalletButton } from '@/components/WalletButton';
/* eslint-disable jsx-a11y/no-noninteractive-tabindex --
  The scrollable feed needs keyboard focus. */
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Captions, ArrowDown, ArrowLeft, ArrowUp, ChevronDown,
  Flag, Info, Maximize2, Pause, Play, Plus, Share2, SlidersHorizontal,
  Volume2, VolumeX, X, EyeOff, Eye, RefreshCw,
} from 'lucide-react';
import { useShortAsset } from './use-short-asset';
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
import { formatCompact, formatNumber, topicLabel } from './shorts-format';

type Props = {
  feed: Short[];
  topics: string[];
  pricing?: ShortsPricing;
  tipping?: Omit<ShortTipTarget, 'id'>;
  topic: string;
  onTopic: (topic: string) => void;
  onLike: (short: Short) => void;
  onComments?: (short: Short) => void;
  onReport: (
    id: string,
    reportId: string,
    reason: string,
    detail: string,
  ) => Promise<boolean | undefined> | void;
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
  barsHidden, onPlaybackChange,
  onDetails, onShare, busy, onPlayback, measurementSession, pricing, tipping, onConnect,
}: {
  barsHidden: boolean; onPlaybackChange: (playing: boolean) => void;
  quality: ShortsQuality; onQuality: (mode: ShortsQuality) => void;
  short: Short; active: boolean; current: boolean; warm: boolean; muted: boolean; busy: boolean;
  onComments?: () => void;
  onMute: () => void; onLike: () => void; onDetails: () => void; onShare: () => void;
  onPlayback?: Props['onPlayback'];
  measurementSession?: string;
  pricing?: ShortsPricing;
  tipping?: Props['tipping']; onConnect?: Props['onConnect'];
}) => {
  const { t } = useTranslation('shorts');
  const video = useRef<HTMLVideoElement>(null);
  const poster = useShortAsset(short.id, 'poster.jpg', short.nsfw);
  const track = useShortAsset(short.id, 'captions.vtt', short.nsfw, !!short.captions);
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
    if (measurement.current.sent < 0 || seconds - measurement.current.sent >= 2
      || (final && seconds > measurement.current.sent) || seconds >= short.duration * 0.95) {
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
      quality, active, observe: observeQuality, onEnded: loop, nsfw: short.nsfw,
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
    playbackStarted.current = !!video.current && !video.current.paused && active && !covered
      && !document.hidden;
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
      onPlaybackChange(false);
    }
  }, [hasFailed, covered, onPlaybackChange]);
  useEffect(() => {
    if (current && (hasFailed || covered)) onPlaybackChange(false);
  }, [current, hasFailed, covered, onPlaybackChange]);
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
    progress.current.sample(
      element.currentTime,
      active && !element.paused && !element.seeking && !document.hidden && !waiting,
    );
    setPosition(element.currentTime);
    if (active) measure();
  };
  const fullscreen = async () => {
    const element = video.current;
    if (!element) return;
    const frame = element.closest('.sv-frame') as HTMLElement;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    } else if (frame.requestFullscreen) {
      await frame.requestFullscreen().catch(() => undefined);
    } else {
      (element as HTMLVideoElement & { webkitEnterFullscreen?: () => void })
        .webkitEnterFullscreen?.();
    }
  };
  return (
    <div className={`sv-composition ${covered ? 'sv-composition--covered' : ''}`}>
      <div className={`sv-frame${hasFailed && !covered ? ' sv-unavailable' : ''}`}>
        {covered ? (
          <ShortsContentWarning
            warning={warning!}
            posterUrl={poster}
            onReveal={() => setRevealedFor(warningKey)}
          />
        ) : (
          <>
            <video
              ref={video}
              poster={poster}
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
                progress.current.sample(
                  video.current?.currentTime || 0,
                  active && !document.hidden && !waiting,
                );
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
                if (active && !event.currentTarget.paused && !manuallyPaused.current) {
                  onPlaybackChange(true);
                }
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
              <track kind="captions" src={track} srcLang={short.language || 'en'} label={t('player.captionsTrack')} />
            </video>
            <button type="button" className="sv-play-surface" aria-label={t(paused ? 'player.playTitle' : 'player.pauseTitle', { title: short.title })} onClick={toggle} disabled={!active || hasFailed} tabIndex={active ? 0 : -1} />
            <div className="sv-top-controls">
              <button type="button" className="sv-round" aria-label={t(paused ? 'player.play' : 'player.pause')} onClick={toggle} disabled={hasFailed}>
                {paused ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
              </button>
              {!!warning && (
              <button type="button" className="sv-warning-reset" onClick={() => setRevealedFor('')}>
                <EyeOff size={16} />
                {' '}
                {t('player.hide')}
              </button>
              )}
              <div className="sv-control-group">
                <button type="button" className="sv-round" aria-label={t(muted ? 'player.unmute' : 'player.mute')} onClick={onMute} aria-pressed={!muted}>
                  {muted ? <VolumeX size={21} /> : <Volume2 size={21} />}
                </button>
                {short.captions && <button type="button" className="sv-round" aria-label={t('player.captions')} aria-pressed={captions} onClick={() => setCaptions((v) => !v)}><Captions size={21} /></button>}
                <button type="button" className="sv-round sv-fullscreen" aria-label={t('player.fullscreen')} onClick={fullscreen}><Maximize2 size={19} /></button>
                <ShortsPlaybackSettings
                  active={active}
                  quality={quality}
                  selection={hls.selection}
                  choices={hls.choices}
                  currentQuality={hls.currentQuality}
                  onQuality={(mode) => {
                    if (mode === quality) hls.resetQuality();
                    onQuality(mode);
                  }}
                  onResolution={hls.selectLevel}
                  onDetails={onDetails}
                />
              </div>
            </div>
            {paused && !hasFailed && !loading && <div className="sv-play-indicator" aria-hidden="true"><Play size={32} fill="currentColor" /></div>}
            {loading && !hasFailed && active && <ShortsVideoLoading buffering={hasFrame} preparing={hls.status === 'preparing'} />}
            {hasFailed && (
            <div className="sv-video-error" role="status">
              <p>{t('player.loadFailed')}</p>
              <button type="button" onClick={() => { setFailed(false); hls.retry(); }}>{t('common.tryAgain')}</button>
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
                  {topicLabel(short.topic).toLowerCase()}
                </span>
                <span title={t('common.viewCount', { count: short.views, formatted: formatNumber(short.views) })}>
                  <Eye size={13} aria-hidden="true" />
                  {' '}
                  {/* "1.2K" takes the plural form of a round thousand, not of 1234. */}
                  {t('common.viewCount', { count: Math.min(short.views, 1000), formatted: formatCompact(short.views) })}
                </span>
                {short.synthetic && <span>{t('common.aiAltered')}</span>}
                {short.sponsored && <span>{t('common.sponsored')}</span>}
              </div>
            </div>
            <div className="sv-timeline" inert={barsHidden}>
              <label className="sv-sr-only" htmlFor={`seek-${short.id}`}>{t('player.seek', { title: short.title })}</label>
              <input
                id={`seek-${short.id}`}
                type="range"
                min="0"
                max={duration || 1}
                step="0.1"
                value={Math.min(position, duration || 1)}
                aria-valuetext={t('player.seekValue', { position: time(position), duration: time(duration) })}
                style={{ '--progress': `${duration ? (position / duration) * 100 : 0}%` } as React.CSSProperties}
                onChange={(event) => {
                  if (video.current) video.current.currentTime = Number(event.target.value);
                  setPosition(Number(event.target.value));
                }}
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
      <div className="sv-actions" role="group" aria-label={t('player.actions')}>
        {!covered && (
          <ShortsLikeButton
            pricing={pricing}
            count={short.likes}
            liked={short.liked}
            disabled={busy || short.mine}
            onLike={onLike}
          />
        )}
        {!covered && onComments && (
        <ShortsCommentButton id={short.id} active={active} onClick={onComments} />
        )}
        {!covered && tipping && (
          <ShortsTipButton
            target={{ ...tipping, id: short.id }}
            creator={short.creator}
            active={active}
            busy={busy}
            onConnect={onConnect}
          />
        )}
        <div className="sv-action">
          <button type="button" className="sv-action-button" aria-label={t('player.copyLink')} title={t('player.share')} onClick={onShare}><Share2 size={23} /></button>
        </div>
        {covered && (
        <div className="sv-action">
          <button type="button" className="sv-action-button" aria-label={t('player.detailsAndReport')} onClick={onDetails}><Info size={24} /></button>
          <span>{t('player.details')}</span>
        </div>
        )}
      </div>
    </div>
  );
};

const LANGUAGES = ['all', 'und', 'en', 'ar', 'fr', 'es', 'de', 'zh'];
const REPORT_REASONS = ['Safety', 'Harassment', 'Copyright', 'Spam', 'Other'];
type HideField = 'hidden' | 'blocked';
type Notice = { key: string; undo?: { field: HideField; value: string } };

export const ShortsViewer = ({
  feed: ranked, topics, topic, onTopic, onLike, onComments, onReport, onStudio, onUpload,
  loadError, onRetry, busy, suspended, ready, personal, social, onConnect, onPlayback,
  measurementSession, shared = false, pagination, pricing, tipping,
}: Props) => {
  const { t } = useTranslation('shorts');
  const networkLabel = freeLikeNetworkLabel(pricing);
  const scroller = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState('');
  const [playing, setPlaying] = useState(false);
  const [barsHidden, setBarsHidden] = useState(false);
  const viewer = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(true);
  const [localQuality, setLocalQuality] = useState<ShortsQuality>('auto');
  const quality = personal?.preferences.quality || localQuality;
  const onQuality = (mode: ShortsQuality) => {
    setLocalQuality(mode); personal?.update({ quality: mode });
  };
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
    prefs?.includeUntagged, prefs?.mode === 'for-you' && prefs.weights,
  ]);
  const order = useRef<{ scope: string; ids: string[] } | undefined>(undefined);
  const previousIds = order.current?.scope === scope ? order.current.ids : undefined;
  const reset = !previousIds;
  const { feed, index } = positionShorts(ranked, previousIds || [], reset ? requestedId || '' : activeId, prefs?.mode);
  const unavailable = !!requestedId && ready && !feed.some((v) => v.id === requestedId);
  const [visible, setVisible] = useState(!document.hidden);
  let emptyTitle = t(ready ? 'empty.noneTitle' : 'empty.loadingTitle');
  let emptyMessage = t(ready ? 'empty.noneText' : 'empty.loadingText');
  if (ready && prefs?.mode === 'following') {
    if (social?.status === 'disconnected') {
      emptyTitle = t('empty.followsDisconnectedTitle'); emptyMessage = t('empty.followsDisconnectedText');
    } else if (social?.status === 'loading') {
      emptyTitle = t('empty.followsLoadingTitle'); emptyMessage = t('empty.followsLoadingText');
    } else if (social?.status === 'error') {
      emptyTitle = t('empty.followsErrorTitle'); emptyMessage = t('empty.followsErrorText');
    }
  }
  if (unavailable) { emptyTitle = t('empty.unavailableTitle'); emptyMessage = t('empty.unavailableText'); }
  if (pagination?.error && !feed.length) { emptyTitle = t('empty.errorTitle'); emptyMessage = pagination.error; }
  if (loadError) { emptyTitle = t('empty.errorTitle'); emptyMessage = loadError; }
  let pageAction = t(pagination?.error ? 'common.tryAgain' : 'viewer.moreShorts');
  if (pagination?.loading) pageAction = t('viewer.loadingMore');
  let why = details && prefs?.topics.includes(details.topic) ? t('details.whyInterest', { topic: topicLabel(details.topic) }) : t('details.whyRanked');
  if (prefs?.mode === 'following') why = t('details.whyFollowing');
  if (prefs?.mode === 'recent') why = t('details.whyRecent');
  if (shared) why = t('details.whyShared');
  const currentId = feed[index]?.id;
  useLayoutEffect(() => {
    setPlaying(false);
    setBarsHidden(false);
  }, [currentId]);

  // Count idle time from actual playback. Keep controls reachable while reading,
  // hovering, navigating with Tab or seeking. Loop and buffer events don't reset it.
  const canFade = playing && visible && !suspended && !filters && !details && !reporting;
  useEffect(() => {
    const root = viewer.current;
    setBarsHidden(false);
    if (!root || !canFade) return undefined;
    let timer: number;
    const bars = '.sv-toolbar, .sv-timeline';
    const reveal = () => {
      window.clearTimeout(timer);
      setBarsHidden(false);
      timer = window.setTimeout(() => {
        if (root.contains(document.activeElement) && document.activeElement?.closest(bars)) return;
        if (window.matchMedia?.('(hover: hover)').matches
          && root.querySelector('.sv-toolbar:hover, .sv-timeline:hover')) return;
        setBarsHidden(true);
      }, 6000);
    };
    const leave = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(bars)) reveal();
    };
    const keyboard = (e: KeyboardEvent) => { if (e.key === 'Tab') reveal(); };
    reveal();
    root.addEventListener('pointermove', reveal, { passive: true });
    root.addEventListener('pointerdown', reveal, { passive: true });
    root.addEventListener('pointerout', leave);
    root.addEventListener('focusin', reveal);
    root.addEventListener('focusout', leave);
    document.addEventListener('keydown', keyboard);
    return () => {
      window.clearTimeout(timer);
      root.removeEventListener('pointermove', reveal);
      root.removeEventListener('pointerdown', reveal);
      root.removeEventListener('pointerout', leave);
      root.removeEventListener('focusin', reveal);
      root.removeEventListener('focusout', leave);
      document.removeEventListener('keydown', keyboard);
    };
  }, [canFade, currentId]);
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
      if (event.defaultPrevented || suspended || details || filters || reporting
        || event.altKey || event.ctrlKey || event.metaKey) return;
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
    setNotice({ key: field === 'hidden' ? 'viewer.shortHidden' : 'viewer.creatorHidden', undo: { field, value } });
  };
  const undo = notice?.undo;
  const share = async (short: Short) => {
    const url = new URL(window.location.href);
    url.searchParams.set('short', short.id);
    try { await navigator.clipboard.writeText(url.href); setNotice({ key: 'viewer.linkCopied' }); } catch { setNotice({ key: 'viewer.linkCopyFailed' }); }
  };
  const feedLoading = !feed.length && !ready && !pagination?.error && !loadError;
  return (
    <div className="sv-viewer" ref={viewer}>
      <header className="sv-toolbar" inert={barsHidden && feed.length > 0 && !unavailable}>
        <div className="sv-toolbar-title">
          <Link to="/" aria-label={t('viewer.backToSuperhero')} className="sv-back"><ArrowLeft size={21} /></Link>
          <Reel size={23} aria-hidden="true" />
          <h1>{t('viewer.title')}</h1>
          {networkLabel && <span className="sv-testnet">{networkLabel}</span>}
        </div>
        {shared ? <Link className="sv-discover" to="/shorts">{t('viewer.backToFeed')}</Link> : (
          <button type="button" className="sv-discover" onClick={() => setFilters(true)}>
            <span>
              {topic !== 'All' && prefs?.mode !== 'recent' ? topicLabel(topic) : t(`modes.${prefs?.mode || 'for-you'}`)}
            </span>
            <ChevronDown size={15} />
          </button>
        )}
        <div className="sv-toolbar-actions">
          {pagination && <button type="button" aria-label={t('viewer.refresh')} title={t('viewer.refresh')} onClick={() => pagination.restart()} disabled={pagination.loading}><RefreshCw size={18} /></button>}
          <button
            type="button"
            className="sv-studio-link"
            onClick={onStudio}
            aria-label={t('viewer.creatorStudio')}
            title={t('viewer.creatorStudio')}
          >
            <Chart size={19} aria-hidden />
            <span>{t('viewer.creatorStudio')}</span>
          </button>
          <button type="button" className="sv-upload" onClick={onUpload} aria-label={t('viewer.upload')}>
            <Plus size={19} />
            <span>{t('viewer.create')}</span>
          </button>
        </div>
      </header>
      <div className="sv-stage">
        <div className="sv-poster sh-ink">
          <img src="/manifesto/camera.webp" alt="" />
          <p className="ink-title">{t('common:comic.shortTip')}</p>
        </div>
        {/* A scrollable region must be focusable for keyboard navigation. */}
        <div
          className="sv-scroll"
          ref={scroller}
          onScroll={(event) => {
            const root = event.currentTarget;
            if (!root.clientHeight) return;
            const next = Math.max(
              0,
              Math.min(feed.length - 1, Math.round(root.scrollTop / root.clientHeight)),
            );
            setActiveId(feed[next]?.id || '');
          }}
          role="region"
          aria-label={t('viewer.feedLabel')}
          tabIndex={0}
        >
          {!unavailable && windowStart > 0 && <div aria-hidden="true" style={{ height: `${windowStart * 100}%` }} />}
          {!unavailable && feed.slice(windowStart, windowEnd).map((short, offset) => {
            const i = windowStart + offset;
            return (
              <article key={short.id} className="sv-slide" data-short-id={short.id} aria-label={t('viewer.slideLabel', { position: i + 1, total: feed.length, title: short.title })} inert={i !== index}>
                <ShortPlayer
                  tipping={tipping}
                  onConnect={onConnect}
                  pricing={pricing}
                  short={short}
                  current={i === index}
                  barsHidden={barsHidden}
                  onPlaybackChange={setPlaying}
                  active={
                    i === index && !suspended && !details && !filters && !reporting && visible
                  }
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
          {feedLoading ? <ShortsPlayerSkeleton /> : (!feed.length || unavailable) && (
            <div className="sv-empty">
              <Reel size={38} />
              <h2>{emptyTitle}</h2>
              <p>{emptyMessage}</p>
              {loadError && <button type="button" onClick={onRetry}>{t('common.tryAgain')}</button>}
              {ready && prefs?.mode === 'following' && social?.status === 'disconnected' && <WalletButton onClick={onConnect}>{t('common.connectWallet')}</WalletButton>}
              {ready && prefs?.mode === 'following' && social?.status === 'error' && <button type="button" onClick={social.retry}>{t('common.tryAgain')}</button>}
              {ready && <button type="button" onClick={() => setFilters(true)}>{t('viewer.adjustFeed')}</button>}
              {unavailable && <Link to="/shorts">{t('common.backToShorts')}</Link>}
              {pagination && (pagination.next || pagination.error) && <button type="button" disabled={pagination.loading} onClick={() => (pagination.next ? pagination.more() : pagination.restart())}>{pageAction}</button>}
            </div>
          )}
        </div>
        {pagination && feed.length > 0 && index === feed.length - 1
          && (pagination.next || pagination.error || pagination.loading) && (
          <div className="sv-page-status">
            {pagination.error && <span role="status">{pagination.error}</span>}
            <button type="button" disabled={pagination.loading} onClick={() => (pagination.next ? pagination.more() : pagination.restart())}>
              {pageAction}
            </button>
          </div>
        )}
        {feed.length > 1 && !unavailable && (
        <div className="sv-navigation">
          <button type="button" aria-label={t('viewer.previousShort')} onClick={() => navigate(index - 1)} disabled={index === 0}><ArrowUp size={24} /></button>
          <span aria-live="polite">
            {index + 1}
            {' '}
            /
            {' '}
            {feed.length}
          </span>
          <button type="button" aria-label={t('viewer.nextShort')} onClick={() => navigate(index + 1)} disabled={index === feed.length - 1}><ArrowDown size={24} /></button>
        </div>
        )}
        {!shared && feed.length > 0 && (
        <div className="sv-scroll-hint">
          {t('viewer.scrollHint')}
          <ArrowDown size={12} />
        </div>
        )}
      </div>
      {notice && (
      <div className="sv-toast" role="status">
        <span>{t(notice.key)}</span>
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
            {t('viewer.undo')}
          </button>
        )}
        <button type="button" aria-label={t('viewer.dismiss')} onClick={() => setNotice(undefined)}><X size={17} /></button>
      </div>
      )}
      {filters && (
        <ShortsDialog label={t('discover.label')} busy={false} onClose={() => setFilters(false)}>
          <section className="sh-modal sv-details">
            <button type="button" className="sh-close" aria-label={t('discover.close')} onClick={() => setFilters(false)}><X size={20} /></button>
            <SlidersHorizontal size={24} />
            <h2>{t('discover.title')}</h2>
            {prefs?.mode === 'recent' ? <p>{t('discover.recentHint')}</p> : (
              <>
                <p>{t('discover.chooseTopic')}</p>
                <div className="sv-topic-grid">{topics.map((value) => <button type="button" key={value} className={topic === value ? 'selected' : ''} aria-pressed={topic === value} onClick={() => { onTopic(value); setFilters(false); }}>{topicLabel(value)}</button>)}</div>
                <small>{t('discover.topicsNote')}</small>
              </>
            )}
            {personal && prefs && (
            <div className="sv-preferences">
              <h3>{t('discover.yourFeed')}</h3>
              <div className="sv-topic-grid">{(['for-you', 'following', 'recent'] as const).map((mode) => <button key={mode} type="button" aria-pressed={prefs.mode === mode} className={prefs.mode === mode ? 'selected' : ''} onClick={() => { personal.update({ mode }); onTopic('All'); }}>{t(`modes.${mode}`)}</button>)}</div>
              <h3>{t('discover.interests')}</h3>
              <div className="sv-topic-grid">{topics.filter((value) => value !== 'All').map((value) => <button type="button" key={value} aria-pressed={prefs.topics.includes(value)} className={prefs.topics.includes(value) ? 'selected' : ''} onClick={() => personal.toggle('topics', value)}>{topicLabel(value)}</button>)}</div>
              <label htmlFor="viewer-language">
                {t('common.language')}
                <select id="viewer-language" value={prefs.language} onChange={(e) => personal.update({ language: e.target.value })}>
                  {prefs.language === 'ru' && <option value="ru">{t('languages.ru')}</option>}
                  {LANGUAGES.map((value) => <option key={value} value={value}>{t(`languages.${value}`)}</option>)}
                </select>
              </label>
              {prefs.includeUntagged && <small>{t('discover.sharedLanguage')}</small>}
              <p>{t('discover.note')}</p>
              <button
                type="button"
                onClick={() => {
                  personal.update({
                    topics: [], hidden: [], blocked: [], language: 'all', mode: 'for-you',
                  }); onTopic('All');
                }}
              >
                {t('discover.reset')}
              </button>
              {!!prefs.blocked.length && (
              <details open={manageHidden} onToggle={(e) => setManageHidden(e.currentTarget.open)}>
                <summary>{t('discover.hiddenCreators', { number: prefs.blocked.length })}</summary>
                {manageHidden && prefs.blocked.map((address) => (
                  <div key={address}>
                    <HiddenCreator address={address} />
                    <button type="button" onClick={() => personal.update({ blocked: prefs.blocked.filter((a) => a !== address) })}>{t('discover.showAgain')}</button>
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
        <ShortsDialog label={t('details.label')} busy={busy || followPending} suspended={followPending} onClose={() => setDetails(undefined)}>
          <section className="sh-modal sv-details">
            <button type="button" className="sh-close" aria-label={t('details.close')} onClick={() => setDetails(undefined)} disabled={busy}><X size={20} /></button>
            <span className="sh-eyebrow">{t('details.eyebrow')}</span>
            <h2><bdi>{details.title}</bdi></h2>
            <ShortsCreator address={details.creator} />
            <ShortsFollow
              key={details.creator}
              address={details.creator}
              onWalletPending={setFollowPending}
            />
            {details.description && <p>{details.description}</p>}
            <dl>
              <dt>{t('common.topic')}</dt>
              <dd>{topicLabel(details.topic)}</dd>
              <dt>{t('common.likes')}</dt>
              <dd>{details.likes}</dd>
              <dt>{t('common.views')}</dt>
              <dd>{t('details.viewsValue', { formatted: formatNumber(details.views) })}</dd>
            </dl>
            <p>{t(networkLabel ? 'details.likesFree' : 'details.likesUnavailable')}</p>
            <details>
              <summary>{t('details.cid')}</summary>
              <code>{details.cid}</code>
            </details>
            {personal && prefs && (
            <>
              <p>
                <strong>{t('details.why')}</strong>
                {' '}
                {why}
              </p>
              <div className="sv-topic-grid">
                <button type="button" onClick={() => { hide('hidden', details.id); }}>{t('details.notInterested')}</button>
                <button type="button" onClick={() => { hide('blocked', details.creator); }}>{t('details.hideCreator')}</button>
              </div>
            </>
            )}
            <button type="button" className="sv-report" disabled={busy} onClick={() => { setReporting({ short: details, id: crypto.randomUUID() }); setReason(''); setDetail(''); setDetails(undefined); }}>
              <Flag size={17} />
              {t('report.title')}
            </button>
          </section>
        </ShortsDialog>
      )}
      {reporting && (
      <ShortsDialog label={t('report.label')} busy={busy} onClose={() => setReporting(undefined)}>
        <form className="sh-modal sv-details" onSubmit={async (e) => { e.preventDefault(); if (!reason || busy) return; const sent = await onReport(reporting.short.id, reporting.id, reason, detail); if (sent) setReporting(undefined); }}>
          <button type="button" className="sh-close" aria-label={t('report.close')} disabled={busy} onClick={() => setReporting(undefined)}><X size={20} /></button>
          <h2>{t('report.title')}</h2>
          <p><bdi>{reporting.short.title}</bdi></p>
          <label htmlFor="short-report-reason">
            {t('report.reason')}
            <select id="short-report-reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
              <option disabled value="">{t('report.chooseReason')}</option>
              {REPORT_REASONS.map((value) => <option key={value} value={value}>{t(`report.reasons.${value}`)}</option>)}
            </select>
          </label>
          <label htmlFor="short-report-detail">
            {t('report.detail')}
            <textarea id="short-report-detail" value={detail} maxLength={1000} rows={4} onChange={(e) => setDetail(e.target.value)} />
          </label>
          <p>{t('report.note')}</p>
          <div className="sv-report-actions">
            <button type="button" disabled={busy} onClick={() => setReporting(undefined)}>{t('common.cancel')}</button>
            <button type="submit" className="primary" disabled={busy || !reason}>{t('report.submit')}</button>
          </div>
        </form>
      </ShortsDialog>
      )}
    </div>
  );
};
