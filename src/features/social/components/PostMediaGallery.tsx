import { CatalogImage } from '@/features/profile-images/CatalogImage';
import { imageUrl } from '@/features/profile-images/api';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AspectMedia, isVideoUrl } from '@/components/AspectMedia';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { postMediaUrls, MAX_POST_IMAGES } from '../utils/postImages';

export const PostMediaGallery = ({ media }: { media: string[] }) => {
  const { t } = useTranslation();
  const [active, setActive] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const opener = useRef<HTMLButtonElement>(null);
  const urls = postMediaUrls(media).slice(0, MAX_POST_IMAGES);
  const images = urls.filter((url) => !isVideoUrl(url) && !unavailable.includes(url));
  const selected = active ? images.indexOf(active) : -1;
  const move = (step: number) => {
    if (images.length) setActive(images[(selected + step + images.length) % images.length]);
  };
  if (!urls.length) return null;
  return (
    <div className="feed-post__media mt-3" role="presentation" onClick={(event) => event.stopPropagation()}>
      <div className={`grid gap-1 overflow-hidden rounded-xl border border-white/10 ${urls.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {urls.map((url, index) => (isVideoUrl(url) ? (
          <AspectMedia key={url} src={url} maxHeight={320} />
        ) : (
          <button
            key={url}
            type="button"
            disabled={unavailable.includes(url)}
            onClick={(event) => {
              opener.current = event.currentTarget;
              setActive(url);
            }}
            aria-label={t('social.images.open', { number: index + 1 })}
            className={`block min-w-0 overflow-hidden bg-black/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-400 ${urls.length === 3 && index === 0 ? 'row-span-2' : ''}`}
          >
            <CatalogImage
              src={imageUrl(url, 'preview') || url}
              onUnavailable={() => setUnavailable((prev) => (
                prev.includes(url) ? prev : [...prev, url]
              ))}
              onLoad={() => setUnavailable((prev) => (
                prev.includes(url) ? prev.filter((item) => item !== url) : prev
              ))}
              loading="lazy"
              decoding="async"
              alt={t('social.images.preview', { number: index + 1 })}
              className={urls.length === 1 ? 'mx-auto block max-h-[520px] w-full object-contain' : 'block h-full max-h-[380px] min-h-0 w-full object-cover'}
              style={urls.length > 1 ? { aspectRatio: urls.length === 3 && index > 0 ? '2 / 1' : '1 / 1' } : undefined}
            />
          </button>
        )))}
      </div>
      <Dialog open={selected >= 0} onOpenChange={(open) => { if (!open) setActive(null); }}>
        <DialogContent
          className="max-w-5xl border-white/10 bg-black/95 p-3 pt-12 text-white sm:p-6 sm:pt-12"
          onClick={(event) => event.stopPropagation()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (images.length > 1 && event.key === 'ArrowLeft') { event.preventDefault(); move(-1); }
            if (images.length > 1 && event.key === 'ArrowRight') { event.preventDefault(); move(1); }
          }}
        >
          <DialogTitle className="sr-only">{t('social.images.viewer')}</DialogTitle>
          <DialogDescription className="sr-only">{t('social.images.viewerHint')}</DialogDescription>
          {selected >= 0 && <CatalogImage src={images[selected]} alt={t('social.images.preview', { number: selected + 1 })} className="mx-auto max-h-[72dvh] max-w-full object-contain" />}
          {images.length > 1 && (
            <div className="flex items-center justify-center gap-6">
              <button type="button" onClick={() => move(-1)} aria-label={t('social.images.previous')} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20"><ChevronLeft aria-hidden /></button>
              <span aria-live="polite" className="text-sm text-white/70">
                {selected + 1}
                {' '}
                /
                {' '}
                {images.length}
              </span>
              <button type="button" onClick={() => move(1)} aria-label={t('social.images.next')} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20"><ChevronRight aria-hidden /></button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
