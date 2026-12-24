import { ChevronRight } from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { type NearbyStatus, useNearbySummary } from '../nearby-summary';
import { FRIENDS_NEARBY_PATH } from '../routes';
import { RadarRings } from './area-rings';
import { PinBadge, StackedAvatars } from './common';

/**
 * Pinned above the chats: who is near right now, or what needs a look (chat
 * locked, sharing off or paused, no location, can't tell). It opens Friends
 * nearby, whose switch is the only way to turn sharing on. Nothing while nobody
 * is near or while it checks: the Nearby tab covers that.
 */
export const ChatNearbyRow = () => {
  const summary = useNearbySummary();
  if (!summary.showInChat) return null;
  const nearby = summary.status === 'nearby';
  return (
    <NavLink to={FRIENDS_NEARBY_PATH} className="chat-nearby-row">
      <PinBadge active className="h-11 w-11" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground">Friends nearby</span>
        <span
          className={cn(
            'line-clamp-2 break-words text-xs',
            nearby ? 'font-medium text-foreground' : 'text-muted-foreground',
          )}
        >
          {summary.text}
        </span>
      </span>
      {nearby && <StackedAvatars people={summary.nearby} size={26} />}
      <ChevronRight size={18} className="shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
    </NavLink>
  );
};

const EMPTY_DETAIL: Partial<Record<NearbyStatus, string>> = {
  unknown: 'Superhero couldn’t check your area. Friends nearby says what’s missing.',
  none: 'Mutual follows who come near show up here, ready to message.',
};

/** The Nearby tab while nobody is near, or while the page checks or can't tell. */
export const ChatNearbyEmpty = () => {
  const { status, text } = useNearbySummary();
  const detail = EMPTY_DETAIL[status];
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
      <RadarRings />
      <p className="mt-2 text-base font-semibold text-foreground">{text}</p>
      {detail && <p className="text-[13px] leading-5 text-muted-foreground">{detail}</p>}
      <Button asChild variant="outline" className="mt-3 rounded-full bg-transparent">
        <Link to={FRIENDS_NEARBY_PATH}>Open Friends nearby</Link>
      </Button>
    </div>
  );
};
