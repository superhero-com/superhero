import {
  useEffect, useRef, useState, type DragEvent, type FormEvent,
} from 'react';
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, Clapperboard,
  CloudUpload, Film, Info, LoaderCircle, LockKeyhole, Megaphone, ScanEye,
  Sparkles, TriangleAlert, ChevronDown,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LazyScheduleDialog } from '@/features/calendar/LazyScheduleDialog';
import { PublishMenu } from '@/features/calendar/PublishMenu';
import { plannedDay } from '@/features/calendar/useMomentLabel';
import type { CalendarChannels } from '@/features/calendar/types';
import type { useShorts } from './use-shorts';
import './shorts-upload.css';
import {
  UploadReview, UploadPublishOverlay,
} from './shorts-upload-publish';
import { formatNumber, topicLabel } from './shorts-format';

const languages = ['und', 'en', 'ar', 'fr', 'es', 'de', 'zh'];
const steps = ['video', 'details', 'review'] as const;
type VideoInfo = { duration: number; width: number; height: number };
const durationLabel = (duration: number) => `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`;

export const ShortsUpload = ({ s }: { s: ReturnType<typeof useShorts> }) => {
  const { t } = useTranslation('shorts');
  const [step, setStep] = useState(Math.min(s.uploadDraft?.step || 0, 2));
  const [revision, setRevision] = useState(s.uploadDraft?.revision || 0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [file, setFile] = useState<File | undefined>(s.uploadDraft?.file);
  const [preview, setPreview] = useState('');
  const [info, setInfo] = useState<VideoInfo>();
  const [previewUnavailable, setPreviewUnavailable] = useState(false);
  const [fileError, setFileError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [title, setTitle] = useState(s.uploadDraft?.title ?? '');
  const [description, setDescription] = useState(s.uploadDraft?.description ?? '');
  const [topic, setTopic] = useState(s.uploadDraft?.topic ?? '');
  const [language, setLanguage] = useState(s.uploadDraft?.language ?? 'und');
  const [captions, setCaptions] = useState(s.uploadDraft?.captions ?? '');
  const [synthetic, setSynthetic] = useState(s.uploadDraft?.synthetic ?? false);
  const [sponsored, setSponsored] = useState(s.uploadDraft?.sponsored ?? false);
  const [rights, setRights] = useState(s.uploadDraft?.rights ?? false);
  const [scheduling, setScheduling] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const topics = s.config?.topics.filter((value) => value !== 'All') || [];
  const selectedTopic = topic;
  const missingDetails = [
    !title.trim() && 'title', !selectedTopic && 'topic', !rights && 'rights',
  ].filter(Boolean);
  const spokenLanguage = (code: string) => t(languages.includes(code) && code !== 'und' ? `languages.${code}` : 'upload.noSpokenLanguage');
  const inputKey = JSON.stringify([
    revision, file?.name, file?.size, file?.lastModified, title.trim(), description.trim(),
    selectedTopic, language, captions, synthetic, sponsored, rights,
  ]);
  const publishing = !!s.uploadPublication;
  const verifying = !publishing && s.busy && s.walletPending && !s.uploadStage;
  const preparing = !publishing && s.busy && !!s.uploadStage;
  const canChoose = !s.busy && s.uploadMaxBytes > 0;
  const canContinue = !!file && (!!info || previewUnavailable) && !fileError;
  let FileIcon = CloudUpload;
  let fileHeading = t('upload.dropTitle');
  let fileHint = t('upload.dropHint', { limit: s.uploadLimitLabel ? t('upload.upTo', { limit: s.uploadLimitLabel }) : t('upload.loadingLimits') });
  if (file) {
    FileIcon = canContinue ? Check : LoaderCircle;
    fileHeading = t(canContinue ? 'upload.fileReady' : 'upload.fileReading');
    fileHint = t(canContinue ? 'upload.fileReadyHint' : 'upload.fileReadingHint');
    if (fileError) {
      FileIcon = TriangleAlert;
      fileHeading = t('upload.fileErrorTitle');
      fileHint = t('upload.fileErrorHint');
    }
  }
  const metadataStatus = t(previewUnavailable ? 'upload.previewUnavailable' : 'upload.readingVideo');
  const uploading = s.uploadStage === 'uploading';
  const processing = s.uploadStage === 'processing';
  const phase = processing ? 2 : Number(uploading);
  const phaseTitles = [t(verifying ? 'upload.phaseVerifying' : 'upload.phaseChecking'), t('upload.phaseSending'), t('upload.phasePreparing')];
  const phaseCopy = [t('upload.phaseCheckingText'), t('upload.phaseSendingText'), t('upload.phasePreparingText')];
  const previewTitle = title.trim() || t('upload.titleFallback');
  const phaseStatus = (index: number) => {
    if (index < phase) return t('common.stepDone');
    return t(index === phase ? 'common.stepActive' : 'common.stepNext');
  };
  let nextLabel = t(['upload.nextDetails', 'upload.nextReview', 'upload.publish'][step]);
  if (step === 1 && !s.actor) nextLabel = t('upload.connectToContinue');
  if (publishing) nextLabel = t('upload.publish');
  else if (s.busy) nextLabel = t('upload.wait');
  const disabled = s.busy || publishing || (step > 0 && s.restoringCreatorSession)
    || !canContinue || (step > 0 && missingDetails.length > 0);
  const { setUploadDraft } = s;
  useEffect(() => {
    setUploadDraft({
      step,
      revision,
      file,
      title,
      description,
      topic,
      language,
      captions,
      synthetic,
      sponsored,
      rights,
    });
  }, [
    step, revision, file, title, description, topic, language, captions, synthetic, sponsored,
    rights, setUploadDraft,
  ]);
  useEffect(() => {
    if (!file) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (!file || (s.uploadPublication && ['registered', 'rechecking', 'published'].includes(s.uploadPublication.status))) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault(); const unloadEvent = event; unloadEvent.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [file, s.uploadPublication]);
  const go = (next: number) => {
    if (s.busy || publishing) return;
    s.clearMessage();
    setStep(next);
    requestAnimationFrame(() => heading.current?.focus());
  };
  const choose = (files: File[]) => {
    if (!canChoose || !files.length) return;
    s.clearMessage(); setDragging(false); setInfo(undefined); setFileError(''); setPreviewUnavailable(false);
    setFile(undefined); setRights(false);
    if (files.length !== 1) { setFileError('upload.chooseOne'); return; }
    const next = files[0];
    if (!/\.(mp4|mov)$/i.test(next.name)) {
      setFileError('upload.chooseType'); return;
    }
    if (!next.size || next.size > s.uploadMaxBytes) {
      setFileError(s.uploadLimitLabel ? 'upload.chooseSize' : 'errors.uploadSettingsUnavailable'); return;
    }
    setRevision((value) => value + 1); setFile(next);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault(); choose(Array.from(event.dataTransfer.files));
  };
  const videoData = () => {
    const data = new FormData();
    data.set('file', file!); data.set('title', title.trim());
    data.set('description', description.trim()); data.set('topic', selectedTopic);
    data.set('language', language); data.set('captions', captions);
    data.set('synthetic', String(synthetic)); data.set('sponsored', String(sponsored));
    data.set('rights', 'true');
    return data;
  };
  const sendVideo = () => s.publishUpload(videoData(), inputKey);
  /** Uploads the video as a private draft, which stays in the Studio until it is published. */
  const saveToCalendar = async (at: number, channels: CalendarChannels) => {
    const { addItem } = await import('@/features/calendar/store');
    const short = await s.prepareDraft(videoData(), inputKey);
    if (!short) throw new Error();
    await addItem(s.actor, {
      at, channels, content: { kind: 'reel', shortId: short.id, title: title.trim() },
    });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled) return;
    if (step === 0) { go(1); return; }
    if (!s.actor) { await s.signIn(); return; }
    if (step === 1) { go(2); return; }
    await sendVideo();
  };
  return (
    <div className="su-composer">
      <header className="su-header">
        <div className="su-title">
          <Clapperboard size={22} aria-hidden="true" />
          <h1>{t('upload.title')}</h1>
        </div>
        <span className="su-draft-badge">
          <span />
          {t('common.draft')}
        </span>
      </header>
      <nav className="su-step-nav" aria-label={t('upload.stepsLabel')}>
        <ol className="su-steps" aria-label={t('upload.progressLabel')}>
          {steps.map((name, index) => (
            <li key={name} className={`${index === step ? 'current' : ''} ${index < step ? 'complete' : ''}`}>
              <button type="button" aria-label={`${index + 1} ${t(`upload.steps.${name}`)}`} aria-current={index === step ? 'step' : undefined} disabled={s.busy || publishing || index > step} onClick={() => go(index)}>
                <span aria-hidden="true">{index < step ? <Check size={16} /> : `0${index + 1}`}</span>
                {t(`upload.steps.${name}`)}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className={`su-workspace ${previewOpen ? 'su-preview-open' : ''}`}>
        <button type="button" className="su-mobile-preview-toggle" disabled={publishing} aria-expanded={previewOpen} aria-controls="su-preview" onClick={() => setPreviewOpen(!previewOpen)}>
          <Film size={17} aria-hidden="true" />
          {t(previewOpen ? 'upload.hidePreview' : 'upload.showPreview')}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <form className="su-editor" onSubmit={submit} noValidate inert={publishing}>
          <div className="su-intro">
            <span className="su-kicker">{t(`upload.kickers.${preparing ? 'preparing' : steps[step]}`)}</span>
            <h2 ref={heading} tabIndex={-1}>
              {(preparing || verifying) ? phaseTitles[phase] : t(`upload.headings.${steps[step]}`)}
            </h2>
            <p>{(preparing || verifying) ? phaseCopy[phase] : t(`upload.intros.${steps[step]}`)}</p>
          </div>
          {verifying && (
            <section className="su-processing" aria-label={t('upload.preparingLabel')}>
              <LockKeyhole size={36} aria-hidden="true" />
              <p role="status">{t('upload.preparingText')}</p>
            </section>
          )}
          {!verifying && (preparing ? (
            <section className="su-processing" aria-label={t('upload.progress')}>
              <div className="su-process-icon"><ScanEye size={36} aria-hidden="true" /></div>
              <div role="status">
                <strong>{uploading ? t('upload.uploaded', { percent: s.uploadProgress }) : phaseTitles[phase]}</strong>
                <progress
                  aria-label={phaseTitles[phase]}
                  max={100}
                  value={uploading ? s.uploadProgress : undefined}
                />
              </div>
              <ol>
                {[t('upload.checkFile'), t('upload.uploadPrivately'), t('upload.prepareVideo')].map((label, index) => (
                  <li key={label} className={index <= phase ? 'reached' : ''} aria-current={index === phase ? 'step' : undefined}>
                    {index < phase ? <CheckCircle2 size={18} aria-hidden="true" /> : <span className="su-process-dot" />}
                    {label}
                    <small>{phaseStatus(index)}</small>
                  </li>
                ))}
              </ol>
              {s.config?.visualModeration && (
              <p>
                <LockKeyhole size={15} aria-hidden="true" />
                {' '}
                {t('upload.moderationNote')}
              </p>
              )}
            </section>
          ) : (
            <>
              {fileError && (
              <p className="su-error" role="alert">
                {t(fileError, { limit: s.uploadLimitLabel })}
                {step > 0 && <button type="button" onClick={() => go(0)}>{t('upload.changeVideo')}</button>}
              </p>
              )}
              {step === 0 && (
                <div
                  className={`su-dropzone ${dragging ? 'dragging' : ''} ${file ? 'has-file' : ''}`}
                  role="region"
                  aria-label={t('upload.dropzone')}
                  onDragOver={(event) => {
                    event.preventDefault(); if (canChoose) setDragging(true);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                      setDragging(false);
                    }
                  }}
                  onDrop={drop}
                >
                  <input
                    ref={input}
                    id="short-file"
                    className="su-file-input"
                    aria-label={t('upload.file')}
                    type="file"
                    accept="video/mp4,video/quicktime,.mp4,.mov"
                    disabled={!canChoose}
                    onChange={(event) => { const control = event.currentTarget; choose(Array.from(control.files || [])); control.value = ''; }}
                  />
                  <div className="su-upload-art" aria-hidden="true">
                    <img src="/manifesto/camera.webp" alt="" />
                    <span className="su-upload-mark"><FileIcon size={22} className={FileIcon === LoaderCircle ? 'su-publish-spinner' : undefined} /></span>
                  </div>
                  <h3>{fileHeading}</h3>
                  <p>{file ? file.name : t('upload.choosePrompt')}</p>
                  <button type="button" className={file ? '' : 'primary'} disabled={!canChoose} onClick={() => input.current?.click()}>
                    {t(file ? 'upload.changeVideo' : 'upload.chooseVideo')}
                    {' '}
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                  {file && (
                  <div className="su-file-facts">
                    <span>{t('units.megabytes', { value: formatNumber(file.size / 1024 / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}</span>
                    <span>{info ? durationLabel(info.duration) : metadataStatus}</span>
                    {info && (
                    <span dir="ltr">
                      {info.width}
                      {' '}
                      ×
                      {' '}
                      {info.height}
                    </span>
                    )}
                  </div>
                  )}
                  {previewUnavailable && (
                  <small role="status">{t('upload.noBrowserPreview')}</small>
                  )}
                  <small>{fileHint}</small>
                </div>
              )}
              {step === 1 && (
              <div className="su-fields">
                <div className="su-form-meta">
                  <span>{t('upload.yourDetails')}</span>
                  <span>{t('upload.required')}</span>
                </div>
                <label className="su-field" htmlFor="short-title">
                  <span className="su-label-row">
                    <span>
                      {t('upload.titleField')}
                      <span className="su-required" aria-hidden="true">*</span>
                    </span>
                    <span className="su-count" aria-hidden="true">{`${title.length}/100`}</span>
                  </span>
                  <input id="short-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} placeholder={t('upload.titlePlaceholder')} required />
                </label>
                <label className="su-field" htmlFor="short-description">
                  <span className="su-label-row">
                    <span>
                      {t('upload.description')}
                      <span className="su-optional">{t('upload.optional')}</span>
                    </span>
                    <span className="su-count" aria-hidden="true">{`${description.length}/1000`}</span>
                  </span>
                  <textarea id="short-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={2} placeholder={t('upload.descriptionPlaceholder')} />
                </label>
                <div className="su-field-pair">
                  <label className="su-field" htmlFor="short-topic">
                    <span>
                      {t('upload.mainTopic')}
                      <span className="su-required" aria-hidden="true">*</span>
                    </span>
                    <select id="short-topic" value={selectedTopic} onChange={(event) => setTopic(event.target.value)} required>
                      <option value="" disabled>{t('upload.chooseTopic')}</option>
                      {topics.map((value) => (
                        <option key={value} value={value}>{topicLabel(value)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="su-field" htmlFor="short-language">
                    <span>{t('upload.spokenLanguage')}</span>
                    <select id="short-language" value={language} onChange={(event) => setLanguage(event.target.value)}>{languages.map((value) => <option key={value} value={value}>{spokenLanguage(value)}</option>)}</select>
                  </label>
                </div>
                <details className="su-captions" hidden>
                  <summary>
                    {t('upload.captions')}
                    <span>{t('upload.captionsOptional')}</span>
                  </summary>
                  <label htmlFor="short-captions">
                    {t('upload.timedCaptions')}
                    <textarea id="short-captions" value={captions} onChange={(event) => setCaptions(event.target.value)} maxLength={10000} rows={5} placeholder={`WEBVTT\n\n00:00.000 --> 00:03.000\n${t('upload.captionsPlaceholder')}`} />
                  </label>
                  <small>{t('upload.captionsNote')}</small>
                </details>
                <fieldset className="su-disclosures">
                  <legend>
                    {t('upload.labels')}
                    <span className="su-optional">{t('upload.labelsHint')}</span>
                  </legend>
                  <div className="su-label-options">
                    <label htmlFor="short-synthetic">
                      <Sparkles size={19} aria-hidden="true" />
                      <span>{t('common.aiAltered')}</span>
                      <input id="short-synthetic" className="su-switch" type="checkbox" role="switch" aria-label={t('upload.aiLabel')} checked={synthetic} disabled={s.busy} onChange={(event) => setSynthetic(event.target.checked)} />
                    </label>
                    <label htmlFor="short-sponsored">
                      <Megaphone size={19} aria-hidden="true" />
                      <span>{t('common.sponsored')}</span>
                      <input id="short-sponsored" className="su-switch" type="checkbox" role="switch" aria-label={t('upload.sponsoredLabel')} checked={sponsored} disabled={s.busy} onChange={(event) => setSponsored(event.target.checked)} />
                    </label>
                  </div>
                  <details className="su-label-help">
                    <summary>
                      <Info size={14} aria-hidden="true" />
                      {t('upload.labelsHelp')}
                      <ChevronDown size={14} aria-hidden="true" />
                    </summary>
                    <p>{t('upload.labelsHelpText')}</p>
                  </details>
                </fieldset>
                <label className="su-rights" htmlFor="short-rights">
                  <input id="short-rights" type="checkbox" checked={rights} disabled={s.busy} onChange={(event) => setRights(event.target.checked)} required />
                  <span>
                    {t('upload.rights')}
                    <span className="su-required" aria-hidden="true">*</span>
                  </span>
                </label>
              </div>
              )}
              {step === 2 && (
                <UploadReview
                  video={{
                    title: title.trim(),
                    description: description.trim(),
                    topic: selectedTopic,
                    synthetic,
                    sponsored,
                  }}
                  busy={s.busy || publishing}
                  onEdit={() => go(1)}
                  languageLabel={spokenLanguage(language)}
                />
              )}
            </>
          ))}
          <div className="su-action-bar">
            <div className="su-actions">
              <span className="su-footer-note">
                <LockKeyhole size={14} aria-hidden="true" />
                {t(step === 2 ? 'upload.freeToPublish' : 'upload.onlyInTab')}
              </span>
              <div className="su-action-end">
                {step === 1 && !publishing && !preparing && !verifying && (
                <p id="su-details-status" className="su-sr-only" role="status">
                  {missingDetails.length ? t('upload.stillNeeded', { items: missingDetails.map((key) => t(`upload.missing.${key}`)).join(', ') }) : t('upload.complete')}
                </p>
                )}
                <div className="su-action-buttons">
                  {s.message && s.messageTone === 'error' && !publishing && (
                  <button type="button" disabled={s.busy} onClick={s.resetUpload}>{t('upload.startNew')}</button>
                  )}
                  {step > 0 && (
                  <button type="button" disabled={s.busy || publishing} onClick={() => go(step - 1)}>
                    <ArrowLeft size={16} aria-hidden="true" />
                    {' '}
                    {t('upload.back')}
                  </button>
                  )}
                  <div className="sh-split-row">
                    <button type="submit" className="primary" disabled={disabled} aria-describedby={step === 1 ? 'su-details-status' : undefined}>
                      {nextLabel}
                      <ArrowRight size={17} aria-hidden="true" />
                    </button>
                    {step === 2 && s.actor && (
                      <PublishMenu
                        nowLabel={t('common:schedule.publishNow')}
                        disabled={disabled}
                        onNow={sendVideo}
                        onSchedule={() => setScheduling(true)}
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </form>
        {scheduling && s.actor && (
          <LazyScheduleDialog
            key={s.actor}
            owner={s.actor}
            kind="reel"
            day={plannedDay()}
            progress={uploading ? t('upload.uploaded', { percent: s.uploadProgress }) : phaseTitles[phase]}
            problem={s.messageTone === 'error' ? s.message : ''}
            onSave={saveToCalendar}
            onClose={(saved) => {
              setScheduling(false);
              if (saved) s.resetUpload();
            }}
          />
        )}
        <aside id="su-preview" className="su-preview" aria-label={t('upload.previewLabel')} inert={publishing}>
          <div className="su-preview-heading">
            <span>{t('upload.yourShortHeading')}</span>
            <span>
              <span />
              {t('upload.preview')}
            </span>
          </div>
          <div className="su-preview-stage">
            <div className={`su-player ${preview ? 'with-video' : ''}`}>
              {preview && !previewUnavailable ? (
                <video
                  key={preview}
                  src={preview}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label={t('upload.previewVideo')}
                  onLoadedMetadata={(event) => {
                    const media = event.currentTarget;
                    if (!Number.isFinite(media.duration) || media.duration < 2
                      || media.duration > 60) {
                      setFileError('upload.badDuration'); setInfo(undefined); return;
                    }
                    setInfo({
                      duration: media.duration,
                      width: media.videoWidth,
                      height: media.videoHeight,
                    });
                  }}
                  onError={() => {
                    setPreviewUnavailable(true); setInfo(undefined);
                  }}
                >
                  <track kind="captions" />
                </video>
              ) : (
                <div className="su-preview-empty">
                  <div className="su-orbit"><img src="/logo.png" alt="" /></div>
                  <p>
                    {previewUnavailable ? t('upload.noPreviewHere') : (
                      <>
                        {t('upload.nextBig')}
                        <br />
                        <strong>{t('upload.bigMoment')}</strong>
                      </>
                    )}
                  </p>
                </div>
              )}
            </div>
          </div>
          <div className="su-preview-copy">
            <span className="su-preview-author">
              <img src="/logo.png" alt="" />
              {t('upload.yourShort')}
            </span>
            <strong><bdi>{previewTitle}</bdi></strong>
            <div className="su-preview-tags">
              {selectedTopic && (
              <span>
                #
                {topicLabel(selectedTopic).toLowerCase()}
              </span>
              )}
              {synthetic && (
              <span>
                <Sparkles size={12} aria-hidden="true" />
                {t('common.aiAltered')}
              </span>
              )}
              {sponsored && (
              <span>
                <Megaphone size={12} aria-hidden="true" />
                {t('common.sponsored')}
              </span>
              )}
            </div>
          </div>
          {!file && <p className="su-preview-note">{t('upload.previewNote')}</p>}
        </aside>
      </div>
      {publishing && <UploadPublishOverlay s={s} />}
    </div>
  );
};
