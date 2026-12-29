import {
  useEffect, useId, useMemo, useRef, useState, type FormEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ImagePlus, X } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { SHORTS_ENABLED } from '@/shorts-enabled';
import { TITLE_MAX, validateArticle } from '@/features/articles/editor-rules';
import { serializeMentions } from '@/features/social/utils/mentions';
import { compressPostImage, MAX_POST_IMAGES, POST_IMAGE_ACCEPT } from '@/features/social/utils/postImages';
import { ApprovePost } from './ApprovePost';
import { explainSchedule } from './explain-schedule';
import {
  ChannelFields, readPlan, TimeFields, type Plan,
} from './PlanFields';
import { toBlob, toStored } from './publish';
import { ScheduleError } from './schedule-api';
import {
  addItem, CalendarStorageError, editItem, getImages, goesOutAlone,
} from './store';
import { dayKey, suggestedMoment, timeKey } from './time';
import type { CalendarContent, CalendarItem, StoredImage } from './types';
import { canGoOutAlone, useAutomatic, useSchedulingConfig } from './useAutomatic';
import type { XAccount } from './useXAccount';

const POST_MAX = 280;

/** Previews of images that are only on this device. */
export const StoredImages = ({ images, onRemove }: {
  images: StoredImage[]; onRemove?: (index: number) => void;
}) => {
  const { t } = useTranslation('calendar');
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = images.map((image) => URL.createObjectURL(toBlob(image)));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [images]);
  if (!urls.length) return null;
  return (
    <ul className="cal-images">
      {urls.map((url, index) => (
        <li key={url}>
          <img src={url} alt={t('image', { number: index + 1 })} />
          {onRemove && (
            <button type="button" aria-label={t('removeImage', { number: index + 1 })} onClick={() => onRemove(index)}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
};

/** Writes a new post on a day, or changes the text, time and places of an item. */
export const ItemForm = ({
  owner, item, day, x, onClose,
}: {
  owner: string; item?: CalendarItem; day?: string; x: XAccount; onClose: () => void;
}) => {
  const { t } = useTranslation('calendar');
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<Plan>(() => {
    const at = item && item.at > Date.now() ? item.at : suggestedMoment(Date.now(), day);
    return {
      day: dayKey(at), time: timeKey(at), channels: item?.channels ?? { superhero: true, x: false },
    };
  });
  const content = item?.content;
  const [text, setText] = useState(content?.kind === 'post' ? content.text : '');
  const [title, setTitle] = useState(content?.kind === 'article' ? content.title : '');
  const [body, setBody] = useState(content?.kind === 'article' ? content.body : '');
  const [images, setImages] = useState<StoredImage[]>([]);
  // An item is not saved before its images are here, which would delete them.
  const [ready, setReady] = useState(!item?.imageCount);
  const loaded = useRef(images);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const config = useSchedulingConfig();
  const { step, change } = useAutomatic(owner);
  const [added, setAdded] = useState<CalendarItem>();
  const paid = !!item && goesOutAlone(item);
  // Scheduled on another device: its images are signed, but not here.
  const elsewhere = paid && !item.imageCount ? item.auto!.media.length : 0;
  const kind = content?.kind ?? 'post';
  const itemId = item?.id;
  const explain = (cause: unknown) => {
    if (cause instanceof ScheduleError) return explainSchedule(t, cause);
    return cause instanceof CalendarStorageError ? t(`storage_${cause.code}`)
      : t('saveFailed', { message: cause instanceof Error ? cause.message : '' });
  };
  const explainRef = useRef(explain);
  explainRef.current = explain;
  useEffect(() => {
    if (!itemId) return;
    getImages(itemId).then(
      (stored) => { loaded.current = stored; setImages(stored); setReady(true); },
      (cause) => setError(explainRef.current(cause)),
    );
  }, [itemId]);

  const mentions = useMemo(() => (content?.kind === 'post' ? content.mentions : []), [content]);
  const { length } = serializeMentions(text, mentions).trim();

  const addImages = async (files: File[]) => {
    setError('');
    try {
      if (images.length + files.length > MAX_POST_IMAGES) throw new Error(t('tooManyImages', { max: MAX_POST_IMAGES }));
      const more = await toStored(await Promise.all(files.map(compressPostImage)));
      setImages((current) => [...current, ...more].slice(0, MAX_POST_IMAGES));
    } catch (cause) {
      setError(explain(cause));
    }
  };

  const nextContent = (): CalendarContent | undefined => {
    if (content?.kind === 'reel') return content;
    if (content?.kind === 'article') {
      const wrong = validateArticle({ title, body }, 'publish');
      if (wrong.title || wrong.body) { setError(t(`social:${wrong.title ?? wrong.body}`, { max: TITLE_MAX })); return undefined; }
      return { ...content, title, body };
    }
    if (!length && !images.length && !elsewhere) { setError(t('emptyPost')); return undefined; }
    if (length > POST_MAX) { setError(t('longPost', { max: POST_MAX })); return undefined; }
    const topic = content?.topic && text.toLowerCase().includes(content.topic)
      ? content.topic : undefined;
    return {
      kind: 'post', text, mentions, topic,
    };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !ready) return;
    const channels = {
      ...plan.channels, x: plan.channels.x && x.state === 'linked' && (kind !== 'post' || !!length),
    };
    // Its own words and places can change after it was due; the time then has to move as well.
    const read = readPlan({ ...plan, channels }, Date.now());
    if ('error' in read) { setError(t(read.error)); return; }
    const next = nextContent();
    if (!next) return;
    setSaving(true);
    setError('');
    try {
      const saved = { at: read.at, channels, content: next };
      if (paid) await change(item, saved, images === loaded.current ? undefined : images);
      else if (item) {
        if (!await editItem(item.id, saved, images)) throw new Error(t('changedElsewhere'));
      } else {
        const created = await addItem(owner, saved, images);
        if (canGoOutAlone(created, config, Date.now())) {
          setAdded(created);
          setSaving(false);
          return;
        }
      }
      onClose();
    } catch (cause) {
      setError(explain(cause));
      setSaving(false);
    }
  };

  const others = !item && (
    <p className="cal-others">
      <Link to={`/articles/new?schedule=${plan.day}`}>{t('writeArticle')}</Link>
      {SHORTS_ENABLED && <Link to={`/shorts/studio/upload?schedule=${plan.day}`}>{t('uploadReel')}</Link>}
    </p>
  );
  if (added && config) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="cal-dialog">
          <ApprovePost item={added} config={config} onClose={onClose} />
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="cal-dialog">
        <form onSubmit={submit} noValidate>
          <DialogTitle>{t(item ? `edit_${kind}` : 'newPost')}</DialogTitle>
          <DialogDescription className="cal-sr">{t('savedHere')}</DialogDescription>
          {others}
          {kind === 'post' && (
            <>
              <label className="cal-text" htmlFor={`${id}-text`}>
                <span>
                  {t('text')}
                  <small className={length > POST_MAX ? 'is-over' : ''}>{`${length}/${POST_MAX}`}</small>
                </span>
                <textarea id={`${id}-text`} dir="auto" rows={4} value={text} disabled={saving} onChange={(event) => setText(event.target.value)} />
              </label>
              <StoredImages
                images={images}
                onRemove={(index) => setImages((all) => all.filter((_, at) => at !== index))}
              />
              {!!elsewhere && <p className="cal-hint">{t('autoImagesElsewhere')}</p>}
              {!elsewhere && images.length < MAX_POST_IMAGES && (
                <button type="button" className="cal-button cal-button--small" disabled={saving || !ready} onClick={() => file.current?.click()}>
                  <ImagePlus size={17} aria-hidden="true" />
                  {t('addImage')}
                </button>
              )}
              <input ref={file} type="file" hidden multiple accept={POST_IMAGE_ACCEPT} aria-label={t('addImage')} onChange={(event) => { const input = event.target; addImages(Array.from(input.files ?? [])); input.value = ''; }} />
            </>
          )}
          {kind === 'article' && (
            <>
              <label className="cal-text" htmlFor={`${id}-title`}>
                <span>{t('articleTitle')}</span>
                <input id={`${id}-title`} dir="auto" maxLength={TITLE_MAX} value={title} disabled={saving} onChange={(event) => setTitle(event.target.value)} />
              </label>
              <label className="cal-text" htmlFor={`${id}-body`}>
                <span>{t('articleBody')}</span>
                <textarea id={`${id}-body`} dir="auto" rows={9} value={body} disabled={saving} onChange={(event) => setBody(event.target.value)} />
              </label>
            </>
          )}
          <TimeFields plan={plan} onChange={setPlan} disabled={saving} />
          <ChannelFields
            plan={plan}
            onChange={setPlan}
            kind={kind}
            x={x}
            hasText={kind !== 'post' || !!length}
            hasImages={!!images.length || !!elsewhere}
            onSuperhero={paid}
            disabled={saving}
          />
          {paid && <p className="cal-hint">{t('autoEditHint')}</p>}
          {step && <p role="status">{t(`autoStep_${step}`)}</p>}
          {error && <p className="cal-error" role="alert">{error}</p>}
          <div className="cal-actions">
            <button type="submit" className="cal-button cal-button--main" disabled={saving || !ready}>{t(item ? 'save' : 'schedule')}</button>
            <button type="button" className="cal-button" disabled={saving} onClick={onClose}>{t('cancel')}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
