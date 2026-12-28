import {
  useEffect, useRef, useState, type KeyboardEvent,
} from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, ChevronLeft, ChevronRight, Pause, Play, X,
} from 'lucide-react';
import { useFeedTour } from '@/hooks/useFeedTour';
import TourArt, { type TourStep } from './TourArt';
import '@/features/manifesto/ink.css';
import './FeedIntro.css';

const slides: { step: TourStep; path?: string }[] = [
  { step: 'trends', path: '/trends/tokens' },
  { step: 'post' },
  { step: 'shorts', path: '/shorts' },
  { step: 'articles', path: '/articles' },
  { step: 'votes', path: '/trends/daos' },
];

const duration = 9000;
const FeedIntro = ({ connected = false, onCompose }: {
  connected?: boolean; onCompose?: () => void;
}) => {
  const { t, i18n } = useTranslation('social');
  const { visible, setVisible } = useFeedTour(connected);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(() => (
    typeof window !== 'undefined' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ));
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(!document.hidden);
  const start = useRef<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLElement>(null);
  const rtl = i18n.dir() === 'rtl';
  const { step, path } = slides[index];
  const rotating = playing && visible && onScreen && tabVisible && !hovered && !focused;

  useEffect(() => {
    if (!visible || !root.current) return undefined;
    const visibility = () => setTabVisible(!document.hidden);
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
      : null;
    observer?.observe(root.current);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [visible]);

  useEffect(() => {
    if (!rotating) return undefined;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % slides.length), duration);
    return () => window.clearInterval(timer);
  }, [rotating]);

  if (!visible) return null;
  const go = (to: number) => {
    setPlaying(false);
    setIndex((to + slides.length) % slides.length);
  };
  const dismiss = () => {
    setVisible(false);
    setIndex(0);
    setOnScreen(true);
    setHovered(false);
    setFocused(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    go(index + ((event.key === 'ArrowRight') !== rtl ? 1 : -1));
  };
  const cta = (
    <>
      {t(`tour.${step}.action`)}
      <ArrowRight size={15} aria-hidden="true" />
    </>
  );

  return (
    <section
      ref={root}
      className="feed-intro sh-ink"
      data-step={step}
      aria-label={t('tour.label')}
      aria-roledescription={t('tour.carousel')}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={(event) => setFocused(event.target.matches(':focus-visible'))}
      onBlurCapture={() => setFocused(false)}
      onTouchStart={({ touches }) => {
        start.current = touches.length === 1
          ? { x: touches[0].clientX, y: touches[0].clientY } : null;
      }}
      onTouchEnd={({ changedTouches }) => {
        if (!start.current) return;
        const dx = changedTouches[0].clientX - start.current.x;
        const dy = changedTouches[0].clientY - start.current.y;
        start.current = null;
        if (Math.abs(dx) > 42 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
          go(index + ((dx < 0) !== rtl ? 1 : -1));
        }
      }}
    >
      <div className="ink-space" aria-hidden="true" />
      <TourArt step={step} />
      <button type="button" className="feed-intro__dismiss" onClick={dismiss} aria-label={t('home.hideIntro')}>
        <X size={16} aria-hidden="true" />
      </button>
      <div className="feed-intro__copy" aria-live={rotating ? 'off' : 'polite'} aria-atomic="true">
        {slides.map((slide, i) => (
          <div key={slide.step} aria-hidden={index !== i}>
            {i === index
              ? <h1 className="ink-title">{t(`tour.${slide.step}.title`)}</h1>
              : <div className="ink-title">{t(`tour.${slide.step}.title`)}</div>}
            <p>{t(`tour.${slide.step}.description`)}</p>
          </div>
        ))}
      </div>
      <div className="feed-intro__footer">
        {path
          ? <Link to={path} className="ink-action">{cta}</Link>
          : <button type="button" onClick={onCompose} className="ink-action">{cta}</button>}
        <div className="feed-intro__controls">
          <button
            type="button"
            aria-label={t(playing ? 'tour.pause' : 'tour.play')}
            onClick={() => {
              if (!playing) {
                setFocused(false);
                setHovered(false);
              }
              setPlaying(!playing);
            }}
          >
            {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          </button>
          <button type="button" onKeyDown={onKeyDown} aria-label={t('tour.prev')} onClick={() => go(index - 1)}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          {slides.map(({ step: key }, i) => (
            <button
              key={key}
              type="button"
              aria-label={t('tour.go', { number: i + 1, title: t(`tour.${key}.title`) })}
              aria-current={index === i ? 'step' : undefined}
              onKeyDown={onKeyDown}
              className="feed-intro__dot"
              onClick={() => go(i)}
            />
          ))}
          <button type="button" onKeyDown={onKeyDown} aria-label={t('tour.next')} onClick={() => go(index + 1)}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
};

export default FeedIntro;
