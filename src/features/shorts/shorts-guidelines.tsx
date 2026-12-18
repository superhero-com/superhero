import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import type { Short } from './types';

export const publicationStatus = (video: Short): NonNullable<Short['publicationStatus']> => {
  if (video.publicationStatus) return video.publicationStatus;
  if (video.status === 'withdrawn') return 'withdrawn';
  return video.status === 'active' ? 'published' : 'draft';
};
export const guidelinesStatus = (video: Short): NonNullable<Short['guidelines']>['status'] => {
  if (video.guidelines) return video.guidelines.status;
  if (video.moderation === 'rejected') return 'ineligible';
  if (video.moderation === 'pending') return 'reviewing';
  if (['ready', 'active'].includes(video.status)) return 'eligible';
  return 'analyzing';
};
export const feedLabel = (video: Short) => i18n.t(`shorts:guidelines.${guidelinesStatus(video)}.title`);

export const ShortsGuidelines = ({ video }: { video: Short }) => {
  const { t } = useTranslation('shorts');
  const status = guidelinesStatus(video);
  if (status === 'unavailable' || video.guidelines?.approval === 'demo') return null;
  return (
    <section className={`ss-guidelines ss-guidelines--${status}`} aria-label={t('guidelines.label')}>
      <div className="ss-guidelines-heading">
        <span className="ss-guidelines-icon"><ShieldCheck size={19} aria-hidden="true" /></span>
        <div>
          <span className="sh-eyebrow">{t('guidelines.eyebrow')}</span>
          <h3>{t(`guidelines.${status}.title`)}</h3>
        </div>
      </div>
      <p>{t(`guidelines.${status}.text`)}</p>
      {status === 'ineligible' && video.guidelines?.reason && <p className="ss-guidelines-reason">{video.guidelines.reason}</p>}
    </section>
  );
};
