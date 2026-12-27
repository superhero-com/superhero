import { ImageProcessingError } from '@/features/profile-images/direct-upload';
import { CatalogImage } from '@/features/profile-images/CatalogImage';
import {
  useEffect, useId, useRef, useState, type DragEvent,
} from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { useTranslation } from 'react-i18next';
import {
  CircleAlert, ImagePlus, RefreshCw, Trash2, ZoomIn, ZoomOut,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { imageUrl } from '@/features/profile-images/api';
import { exportImageCrop } from '@/features/profile-images/crop';
import type { useImageSession } from '@/features/profile-images/useImageSession';
import { editorFailure, networkLabel } from './editor-failure';
import { uploadArticleImage, type CoverProgress } from './cover-upload';
import {
  COVER_ASPECT, COVER_HEIGHT, COVER_TYPES, COVER_WIDTH,
  coverDimensionsError, coverFileError, type CoverFileError,
} from './editor-rules';
import 'react-easy-crop/react-easy-crop.css';
import '@/features/profile-images/profile-image-crop.css';

type Selected = { url: string; bitmap: ImageBitmap };

const CropDialog = ({ image, onCancel, onApply }: {
  image: Selected;
  onCancel: () => void;
  onApply: (area: Area) => void;
}) => {
  const { t } = useTranslation(['social', 'common']);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area>();
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          // Focus the dialog itself so touch users do not get a ring on the slider.
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className="profile-image-crop-dialog article-editor__dialog article-editor__crop flex w-[calc(100vw-2rem)] max-w-[560px] max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-y-auto rounded-2xl border-white/10 bg-[var(--background-color)] p-0 text-white"
      >
        <div className="border-b border-white/10 px-5 py-4 pe-12">
          <DialogTitle className="text-base font-semibold">{t('articles.editor.coverCrop')}</DialogTitle>
        </div>
        <div className="space-y-4 p-5">
          <DialogDescription className="text-sm text-white/60">{t('articles.editor.coverCropHint')}</DialogDescription>
          <div className="relative w-full overflow-hidden rounded-lg bg-black aspect-[4/3] max-h-[48dvh]" data-testid="cover-crop-area">
            <Cropper
              image={image.url}
              crop={crop}
              zoom={zoom}
              aspect={COVER_ASPECT}
              objectFit="cover"
              showGrid={false}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropAreaChange={(_percent, pixels) => setArea(pixels)}
              disableAutomaticStylesInjection
              zoomWithScroll={false}
              cropperProps={{ 'aria-label': t('common:profileImages.cropArea') }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="article-editor__icon-button" aria-label={t('common:profileImages.zoomOut')} disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - 0.1))}><ZoomOut aria-hidden /></button>
            <input aria-label={t('common:profileImages.zoom')} type="range" min={1} max={3} step={0.01} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} className="profile-image-zoom min-w-0 flex-1 cursor-pointer" />
            <button type="button" className="article-editor__icon-button" aria-label={t('common:profileImages.zoomIn')} disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + 0.1))}><ZoomIn aria-hidden /></button>
          </div>
        </div>
        <div className="article-editor__dialog-actions border-t border-white/10 px-5 py-4">
          <button type="button" className="article-reader__button" onClick={onCancel}>{t('common:buttons.cancel')}</button>
          <button type="button" className="article-reader__button article-reader__button--primary" disabled={!area} onClick={() => area && onApply(area)}>{t('articles.editor.coverUse')}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

type Props = {
  /** Cover image reference (`ipfs:superhero:images:<cid>`). */
  value: string | null;
  onChange: (reference: string | null) => void;
  /** The form's own, so that the cover and the article take one sign-in. */
  session: Pick<ReturnType<typeof useImageSession>, 'authenticate' | 'current'> & {
    invalidate?: () => void;
  };
  /** True while a cover is being cropped or uploaded, so the form can wait for it. */
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
};

/** Cover picker: choose or drop an image, crop it to 1.91:1, upload it, then replace or remove. */
export const CoverField = ({
  value, onChange, session, onBusyChange, disabled,
}: Props) => {
  const { t } = useTranslation(['social', 'common']);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController | null>(null);
  const [selected, setSelected] = useState<Selected>();
  const [progress, setProgress] = useState<CoverProgress & { preview: string }>();
  const [error, setError] = useState<CoverFileError>();
  const [dragging, setDragging] = useState(false);
  const busy = !!selected || !!progress;

  // The crop dialog is modal, so only an upload in flight holds the form.
  const uploading = !!progress;
  useEffect(() => { onBusyChange?.(uploading); }, [uploading, onBusyChange]);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => () => {
    if (selected) { selected.bitmap.close(); URL.revokeObjectURL(selected.url); }
  }, [selected]);

  const choose = async (file?: File) => {
    if (!file || busy) return;
    setError(undefined);
    const fileError = coverFileError(file);
    if (fileError) { setError(fileError); return; }
    try {
      const bitmap = await createImageBitmap(file);
      const sizeError = coverDimensionsError(bitmap.width, bitmap.height);
      if (sizeError) { bitmap.close(); setError(sizeError); return; }
      setSelected({ bitmap, url: URL.createObjectURL(file) });
    } catch {
      setError({ key: 'articles.editor.coverOpenError' });
    }
  };

  const upload = async (area: Area) => {
    if (!selected) return;
    const { bitmap } = selected;
    let preview = '';
    const controller = new AbortController();
    operation.current = controller;
    try {
      const size = { width: COVER_WIDTH, height: COVER_HEIGHT };
      const blob = await exportImageCrop(bitmap, area, size);
      preview = URL.createObjectURL(blob);
      setSelected(undefined);
      setProgress({ stage: 'uploading', percent: 0, preview });
      const reference = await uploadArticleImage(blob, {
        authenticate: session.authenticate,
        isCurrent: (address) => session.current.current === address,
        onProgress: (next) => setProgress({ ...next, preview }),
        signal: controller.signal,
      });
      onChange(reference);
    } catch (cause) {
      setSelected(undefined);
      if (!controller.signal.aborted) {
        setError(cause instanceof ImageProcessingError
          ? { key: 'articles.editor.imageError', values: { message: cause.message } }
          : {
            key: editorFailure(cause, 'cover', session.invalidate),
            values: { network: networkLabel },
          });
      }
    } finally {
      if (operation.current === controller) operation.current = null;
      setProgress(undefined);
      if (preview) URL.revokeObjectURL(preview);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) choose(event.dataTransfer.files?.[0]);
  };
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      if (!disabled && !busy) setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop,
  };

  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hintId, error ? errorId : ''].filter(Boolean).join(' ');
  const shown = progress?.preview || (value ? imageUrl(value, 'full') : null);

  return (
    <div className="article-editor__field" role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
      <span id={`${id}-label`} className="article-editor__label">{t('articles.editor.coverLabel')}</span>
      <p id={hintId} className="article-editor__hint">{t('articles.editor.coverHint')}</p>
      {shown ? (
        <div className={`article-editor__cover${progress ? ' is-uploading' : ''}`} data-testid="cover-preview" {...dropProps}>
          <CatalogImage src={shown} alt={t('articles.editor.coverAlt')} />
          {progress ? (
            <div className="article-editor__cover-progress" role="status">
              <span className="article-editor__cover-progress-text">
                {t(`articles.editor.cover_${progress.stage}`, { percent: progress.percent })}
              </span>
              <span
                className="article-editor__progress"
                role="progressbar"
                aria-label={t('articles.editor.coverProgress')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress.percent}
              >
                <span style={{ width: `${Math.max(4, progress.percent)}%` }} />
              </span>
              <button type="button" className="article-reader__button article-editor__on-image" onClick={() => operation.current?.abort()}>
                {t('articles.editor.coverCancel')}
              </button>
            </div>
          ) : (
            <div className="article-editor__cover-actions">
              <button type="button" className="article-reader__button article-editor__on-image" disabled={disabled} onClick={() => input.current?.click()}>
                <RefreshCw aria-hidden />
                {t('articles.editor.coverReplace')}
              </button>
              <button type="button" className="article-reader__button article-editor__on-image" disabled={disabled} onClick={() => { setError(undefined); onChange(null); }}>
                <Trash2 aria-hidden />
                {t('articles.editor.coverRemove')}
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          className={`article-editor__dropzone${dragging ? ' is-dragging' : ''}${error ? ' has-error' : ''}`}
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
          aria-describedby={describedBy}
          {...dropProps}
        >
          <ImagePlus aria-hidden />
          <span className="article-editor__dropzone-title">{t('articles.editor.coverAdd')}</span>
          <span className="article-editor__dropzone-text">{t('articles.editor.coverDrop')}</span>
        </button>
      )}
      {error && (
        <p id={errorId} className="article-editor__error article-editor__error--block" role="alert">
          <CircleAlert aria-hidden />
          {t(error.key, error.values)}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept={COVER_TYPES.join(',')}
        aria-label={t('articles.editor.coverChoose')}
        hidden
        onChange={(event) => { const element = event.target; const file = element.files?.[0]; element.value = ''; choose(file); }}
      />
      {selected && (
        <CropDialog
          image={selected}
          onCancel={() => setSelected(undefined)}
          onApply={(area) => { upload(area); }}
        />
      )}
    </div>
  );
};
