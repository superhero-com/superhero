import { useEffect, useRef, useState } from 'react';
import { Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { freeLikeNetworkLabel, type ShortsPricing } from './shorts-pricing';

export const ShortsLikeButton = ({
  count, liked, disabled, onLike, pricing,
}: {
  count: number; liked: boolean; disabled: boolean; onLike: () => void;
  pricing?: ShortsPricing;
}) => {
  const { t } = useTranslation('shorts');
  const payment = freeLikeNetworkLabel(pricing);
  const availableLabel = t(payment ? 'like.like' : 'like.unavailable');
  const previous = useRef({ count, liked });
  const [motion, setMotion] = useState({ from: count, to: count, celebrate: false });
  useEffect(() => {
    if (previous.current.count === count && previous.current.liked === liked) return;
    setMotion({
      from: previous.current.count,
      to: count,
      celebrate: liked && !previous.current.liked,
    });
    previous.current = { count, liked };
  }, [count, liked]);
  const changing = motion.to === count && motion.from !== count;
  return (
    <div className="sv-action sv-like-action">
      <div className="sv-like-heart" key={liked ? 'liked' : 'unliked'}>
        <button
          type="button"
          className={`sv-action-button ${liked ? 'is-liked' : ''} ${motion.celebrate ? 'sv-like-pop' : ''}`}
          aria-label={liked ? t('like.liked') : availableLabel}
          title={liked ? t('like.liked') : availableLabel}
          aria-pressed={liked}
          disabled={disabled || liked || !payment}
          onClick={onLike}
        >
          <Heart size={25} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
        {motion.celebrate && liked && <span className="sv-like-ring" aria-hidden="true" />}
        {motion.celebrate && liked && (
          <span className="sv-like-burst" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((particle) => <Heart key={particle} size={12} fill="currentColor" />)}
          </span>
        )}
      </div>
      <strong className="sv-like-count" role="status" aria-live="polite" aria-atomic="true">
        <span className="sv-sr-only">{t('like.count', { count })}</span>
        <span
          key={count}
          className={`sv-like-digits ${changing ? 'is-changing' : ''} ${motion.from > count ? 'is-decreasing' : ''}`}
          aria-hidden="true"
        >
          {changing && <span className="sv-like-old">{motion.from}</span>}
          <span className="sv-like-new">{count}</span>
        </span>
      </strong>
    </div>
  );
};
