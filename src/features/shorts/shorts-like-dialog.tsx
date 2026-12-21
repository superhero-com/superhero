import { useEffect, useRef } from 'react';
import { Heart, HeartCrack, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ShortsDialog } from './shorts-dialog';
import type { LikePhase } from './shorts-like-feedback';
import supportHeart from './assets/support-heart.png';
import './shorts-like-dialog.css';

interface Props {
  title: string;
  phase: LikePhase;
  onClose: () => void;
}

/** Visual feedback only. The originating heart click owns the wallet request. */
export const ShortsLikeDialog = ({ title, phase, onClose }: Props) => {
  const { t } = useTranslation('shorts');
  const close = useRef(onClose);
  close.current = onClose;
  const failed = phase === 'cancelled' || phase === 'error';
  useEffect(() => {
    if (!failed) return undefined;
    const timer = setTimeout(() => close.current(), 1800);
    return () => clearTimeout(timer);
  }, [phase, failed]);
  return (
    <ShortsDialog label={t('like.label')} busy={!failed} suspended keepVisibleWhenSuspended onClose={onClose} className="sh-like-feedback">
      <section className={`sh-modal sh-support is-${phase}`}>
        <div className="sh-support-art" aria-hidden="true">
          <div className="sh-support-halo" />
          <div className="sh-support-orbit" />
          <img src={supportHeart} width="1280" height="1280" alt="" draggable="false" />
          {phase === 'error' && <span className="sh-support-cancel-mark"><HeartCrack size={30} /></span>}
        </div>
        <span className="sh-eyebrow">{t(failed ? 'like.eyebrowFailed' : 'like.eyebrow')}</span>
        <div role="status" aria-live="polite" aria-atomic="true">
          <h2>{t(`like.titles.${phase}`)}</h2>
          <p className="sh-support-copy">
            {t(`like.texts.${phase}`)}
          </p>
        </div>
        <div className="sh-support-video">
          <Heart size={16} aria-hidden="true" />
          <span><bdi>{title}</bdi></span>
        </div>
        {!failed && (
          <p className="sh-support-note">
            <LoaderCircle size={15} aria-hidden="true" />
            {t('like.feeCovered')}
          </p>
        )}
      </section>
    </ShortsDialog>
  );
};
