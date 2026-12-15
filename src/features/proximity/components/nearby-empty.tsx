import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { FRIEND_LEVELS_PATH } from '../routes';
import type { FriendRow } from '../view';
import { RadarRings } from './area-rings';
import { SectionTitle, StackedAvatars } from './common';

const TITLE = {
  checking: 'Checking who’s near…',
  unknown: 'Can’t tell who’s near right now',
  none: 'No friends nearby right now',
} as const;

/**
 * Sharing is on and nobody matches: whether the page can tell (`state`, see
 * `useFriendsNearby().nearbyState`), what happens next, and who can see us.
 * `alerts` is false unless a match would alert, so it promises none then.
 */
export const NearbyEmpty = ({ state, alerts, canSee }: {
  state: keyof typeof TITLE;
  alerts: boolean;
  canSee: readonly FriendRow[];
}) => {
  let detail: string | null = null;
  if (state === 'unknown') detail = 'Superhero couldn’t check your area. Refresh to try again.';
  else if (state === 'none') {
    // A page can only tell while it runs, unlike the phone app.
    detail = alerts
      ? 'You’ll get an alert if a mutual follow comes near while chat is unlocked.'
      : 'Mutual follows who come near show up here.';
  }
  return (
    <>
      <div className="flex flex-col items-center px-8 pb-2 pt-7 text-center">
        <RadarRings />
        <p className="mt-4 text-[17px] font-medium text-foreground">{TITLE[state]}</p>
        {detail && <p className="mt-1.5 text-sm leading-5 text-muted-foreground">{detail}</p>}
      </div>
      <SectionTitle title="Who can see you" />
      <Link
        to={FRIEND_LEVELS_PATH}
        className="flex items-center gap-3 border-b border-border py-3 hover:bg-white/[0.03]"
      >
        {canSee.length > 0 && <StackedAvatars people={canSee} max={5} size={30} />}
        <span className="flex-1 text-[15px] font-medium text-foreground">
          {canSee.length === 0
            ? 'Nobody yet'
            : `${canSee.length} mutual follow${canSee.length === 1 ? '' : 's'}`}
        </span>
        <ChevronRight size={20} className="text-muted-foreground rtl:rotate-180" aria-hidden />
      </Link>
    </>
  );
};
