import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2, ChevronDown, Clock3, Globe2, Hash, Info, LoaderCircle, Megaphone,
  Pencil, ShieldCheck, Sparkles, TriangleAlert,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { topicLabel } from './shorts-format';
import type { useShorts } from './use-shorts';
import type { Short } from './types';

type State = ReturnType<typeof useShorts>;
export const UploadReview = ({
  video, languageLabel, busy, onEdit,
}: {
  video: Pick<Short, 'title' | 'description' | 'topic' | 'synthetic' | 'sponsored'>;
  languageLabel: string; busy: boolean; onEdit: () => void;
}) => {
  const { t } = useTranslation('shorts');
  return (
    <div className="su-review">
      <section className="su-review-short" aria-label={t('upload.yourShort')}>
        <div className="su-review-heading">
          <span>{t('upload.detailsHeading')}</span>
          <button type="button" disabled={busy} onClick={onEdit}>
            <Pencil size={14} aria-hidden="true" />
            {t('upload.editDetails')}
          </button>
        </div>
        <h3><bdi>{video.title}</bdi></h3>
        {video.description && <p className="su-description">{video.description}</p>}
        <dl className="su-review-facts">
          <div>
            <dt>
              <Hash size={14} aria-hidden="true" />
              {t('common.topic')}
            </dt>
            <dd>{topicLabel(video.topic)}</dd>
          </div>
          <div>
            <dt>
              <Globe2 size={14} aria-hidden="true" />
              {t('common.language')}
            </dt>
            <dd>{languageLabel}</dd>
          </div>
        </dl>
        {(video.synthetic || video.sponsored) && (
        <div className="su-tags">
          {video.synthetic && (
          <span>
            <Sparkles size={13} aria-hidden="true" />
            {t('common.aiAltered')}
          </span>
          )}
          {video.sponsored && (
          <span>
            <Megaphone size={13} aria-hidden="true" />
            {t('common.sponsored')}
          </span>
          )}
        </div>
        )}
      </section>
      <div className="su-review-ready">
        <ShieldCheck size={22} aria-hidden="true" />
        <div>
          <strong>{t('upload.readyTitle')}</strong>
          <span>{t('upload.readyText')}</span>
        </div>
      </div>
      <div className="su-review-help">
        <details>
          <summary>
            <Info size={15} aria-hidden="true" />
            {t('upload.aboutTitle')}
            <ChevronDown size={15} className="su-info-chevron" aria-hidden="true" />
          </summary>
          <div>
            <p>{t('upload.aboutCost')}</p>
            <p>{t('upload.aboutLink')}</p>
          </div>
        </details>
      </div>
    </div>
  );
};

export const UploadPublishOverlay = ({ s }: { s: State }) => {
  const { t } = useTranslation('shorts');
  const publication = s.uploadPublication!;
  const done = publication.status === 'published';
  const registered = publication.status === 'registered';
  const failed = publication.status === 'error';
  const reviewing = publication.status === 'reviewing';
  const publishing = publication.status === 'publishing' || publication.status === 'rechecking';
  let phase = s.uploadStage === 'processing' ? 1 : 0;
  if (publication.status === 'publishing' || publication.shortId) phase = 2;
  if (done || registered) phase = 3;
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    return () => { requestAnimationFrame(() => { if (previous?.isConnected) previous.focus(); }); };
  }, []);
  let StatusIcon = LoaderCircle;
  if (done || registered) StatusIcon = CheckCircle2;
  if (failed) StatusIcon = TriangleAlert;
  if (reviewing) StatusIcon = Clock3;
  let title = ['uploading', 'preparing', 'publishing'][phase];
  let copy = s.uploadStage === 'processing' ? 'preparing' : 'uploading';
  const percent = phase > 0 ? 100 : s.uploadProgress ?? 0;
  if (s.uploadReconnecting) { title = 'reconnecting'; copy = 'reconnecting'; }
  if (publishing) copy = 'publishing';
  if (registered) { title = 'registered'; copy = 'registered'; }
  if (publication.status === 'rechecking') copy = 'rechecking';
  if (done) { title = 'done'; copy = 'done'; }
  if (failed) { title = 'failed'; copy = 'failed'; }
  if (reviewing) { title = 'queued'; copy = 'queued'; }
  const stageStatus = (index: number) => {
    if (index === 1 && phase > 1 && !failed) return '100%';
    if (index < phase) return t('common.stepDone');
    if (index > phase) return t('common.stepNext');
    if (reviewing) return t('publish.awaitingReview');
    return t(failed ? 'common.tryAgain' : 'common.stepActive');
  };
  return (
    <section className="su-publish-overlay" aria-label={t('publish.label')}>
      <div className={`su-publish-content ${done ? 'is-live' : ''}`}>
        <div className="su-publish-art" aria-hidden="true">
          <StatusIcon className={!done && !registered && !failed && !reviewing ? 'su-publish-spinner' : undefined} size={40} />
        </div>
        <div role="status" aria-atomic="true">
          <h2 ref={heading} tabIndex={-1}>{t(`publish.${title}Title`)}</h2>
          <p>{t(`publish.${copy}Text`)}</p>
          {failed && s.message && <p role="alert">{s.message}</p>}
        </div>
        <ol className="su-publish-steps" aria-label={t('publish.progress')}>
          {[t('publish.stepUpload'), t('publish.stepPrepare'), t(reviewing ? 'publish.stepReview' : 'publish.stepPublish')].map((label, index) => (
            <li key={label} className={index < phase ? 'complete' : ''} aria-current={index === phase ? 'step' : undefined}>
              <span className="su-publish-step-icon" aria-hidden="true">{index < phase ? <CheckCircle2 size={19} /> : index + 1}</span>
              <span>{label}</span>
              <small>{index === 0 && !failed ? `${percent}%` : stageStatus(index)}</small>
              {index === 0 && !failed && <progress aria-label={t('publish.videoUpload')} max={100} value={percent} />}
              {index === 1 && phase === 1 && !failed && (
                <div
                  className="su-preparation-meter"
                  role="progressbar"
                  aria-label={t('publish.stepPrepare')}
                  aria-valuetext={t(s.uploadReconnecting ? 'publish.reconnecting' : 'common.stepActive')}
                />
              )}
              {index === 1 && phase > 1 && !failed && <progress aria-label={t('publish.stepPrepare')} max={100} value={100} />}
            </li>
          ))}
        </ol>
        {(done || registered || failed || reviewing || (publishing && publication.shortId)) && (
          <div className="su-publish-actions">
            {done && <Link className="ss-button primary" to={`/shorts?short=${publication.shortId}`}>{t('common.watchAndShare')}</Link>}
            {publication.shortId && <Link className="ss-button" to={`/shorts/studio/video/${publication.shortId}`}>{t('publish.viewInStudio')}</Link>}
            {failed && <button type="button" disabled={s.busy} onClick={s.resetUpload}>{t('upload.startNew')}</button>}
            {(failed || reviewing) && <button type="button" disabled={s.busy} onClick={s.dismissPublication}>{t('publish.backToDetails')}</button>}
            {(done || registered || reviewing) && <button type="button" disabled={s.busy} onClick={s.resetUpload}>{t('common.createAnother')}</button>}
          </div>
        )}
      </div>
    </section>
  );
};
