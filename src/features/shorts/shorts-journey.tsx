import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Short } from './types';
import { guidelinesStatus, publicationStatus } from './shorts-guidelines';
import { publicationProgress } from './shorts-publication-session';

type Props = { video: Short; busy: boolean; publish: () => void };
export const ShortsJourney = ({ video, busy, publish }: Props) => {
  const { t } = useTranslation('shorts');
  const status = publicationStatus(video);
  const live = status === 'published';
  const guidelines = guidelinesStatus(video);
  const eligible = guidelines === 'eligible';
  const progress = publicationProgress(video);
  const registered = progress === 'registered';
  const failed = progress === 'failed';
  const pending = !failed && (!!video.publicationRequest || video.publicationPending);
  const canPublish = status === 'draft' && guidelines !== 'ineligible' && video.moderation !== 'rejected' && !pending && !registered;
  let state = 'ready';
  if (guidelines === 'analyzing' || guidelines === 'unavailable') state = 'checking';
  if (guidelines === 'reviewing') state = 'reviewing';
  if (pending) state = eligible ? 'publishing' : 'queued';
  if (registered) state = 'registered';
  if (failed && eligible && status === 'draft') state = 'failed';
  if (guidelines === 'ineligible') state = 'ineligible';
  if (live && eligible) state = 'live';
  if (status === 'withdrawn') state = 'withdrawn';
  return (
    <section className="ss-journey" aria-label={t('journey.label')}>
      <div className="ss-journey-body">
        <div role="status" aria-atomic="true">
          <h2>{t(`journey.${state}.title`)}</h2>
          <p>{t(`journey.${state}.text`)}</p>
        </div>
        <div className="ss-action-row">
          {live && eligible && <Link className="ss-button primary" to={`/shorts?short=${video.id}`}>{t('common.watchAndShare')}</Link>}
          {canPublish && <button type="button" className="primary" disabled={busy} onClick={publish}>{t('journey.publish')}</button>}
          {status === 'withdrawn' && <Link className="ss-button primary" to="/shorts/studio/upload">{t('common.createAnother')}</Link>}
        </div>
      </div>
    </section>
  );
};
