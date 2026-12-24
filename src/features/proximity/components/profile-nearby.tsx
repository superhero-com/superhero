import { ChevronRight, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';

import { cn } from '@/lib/utils';

import { useNearbySummary } from '../nearby-summary';
import { FRIENDS_NEARBY_PATH } from '../routes';
import { PinBadge, StackedAvatars } from './common';

/** Own profile header: a map pin whose badge counts the friends near right now. */
export const ProfileNearbyButton = ({ className }: { className: string }) => {
  const { available, nearby } = useNearbySummary();
  if (!available) return null;
  const label = nearby.length > 0
    ? `Friends nearby, ${nearby.length} near you now`
    : 'Friends nearby';
  return (
    <Link to={FRIENDS_NEARBY_PATH} aria-label={label} title="Friends nearby" className={cn(className, 'relative')}>
      <MapPin className="h-4 w-4" aria-hidden />
      {nearby.length > 0 && (
        <span className="absolute -end-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-emerald-700 px-1 text-[10px] font-bold leading-none text-white">
          {nearby.length}
        </span>
      )}
    </Link>
  );
};

/** Own profile, under the header: says who is near, and opens Friends nearby. */
export const ProfileNearbyCard = () => {
  const summary = useNearbySummary();
  if (!summary.available) return null;
  return (
    <Link
      to={FRIENDS_NEARBY_PATH}
      data-testid="profile-nearby-card"
      className="mb-4 flex items-center gap-3 rounded-2xl border border-solid border-white/10 bg-white/[0.02] px-4 py-3 transition-colors hover:bg-white/[0.05]"
    >
      <PinBadge active={summary.canMatch} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-foreground">Friends nearby</span>
        <span className="line-clamp-2 break-words text-[13px] text-muted-foreground">
          {summary.text}
        </span>
      </span>
      {summary.nearby.length > 0 && <StackedAvatars people={summary.nearby} />}
      <ChevronRight size={18} className="shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
    </Link>
  );
};
