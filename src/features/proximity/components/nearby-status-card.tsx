import { useId } from 'react';
import { Lock } from 'lucide-react';

import { cn } from '@/lib/utils';

import { LEVEL_NOUN } from '../labels';
import type { Level } from '../protocol';
import { PinBadge, PLAIN_BUTTON } from './common';

interface NearbyStatusCardProps {
  enabled: boolean;
  /** Paused on this device for safety: off here until the switch resumes it. */
  paused: boolean;
  /** Why sharing is on but nothing goes out, as `useFriendsNearby().sharingHeld` says. */
  held: 'location' | 'link' | null;
  defaultLevel: Level;
  /** How many friends get an area while sharing is on. */
  canSee: number;
  disabled: boolean;
  onToggle: (on: boolean) => void;
}

function statusLines(
  enabled: boolean,
  paused: boolean,
  held: NearbyStatusCardProps['held'],
  defaultLevel: Level,
  canSee: number,
): [title: string, subtitle: string] {
  if (paused) return ['Paused on this device', 'Turn on to resume sharing'];
  if (!enabled) return ['Not sharing', 'Turn on to see which mutual follows are near you'];
  // Another device of theirs may well be sharing: only this one has no location.
  if (held === 'location') {
    return ['Not sharing from this device', 'Superhero can’t get your location'];
  }
  if (held === 'link') return ['Not sharing right now', 'Link your chat key to share your area'];
  return [
    defaultLevel === 'off' ? 'Sharing with friends you pick' : `Sharing ${LEVEL_NOUN[defaultLevel]}`,
    canSee === 0 ? 'No friends can get it yet' : `${canSee} friend${canSee === 1 ? '' : 's'} can get it`,
  ];
}

/** What we share and with how many, the on/off switch, and the privacy promise. */
export const NearbyStatusCard = ({
  enabled, paused, held, defaultLevel, canSee, disabled, onToggle,
}: NearbyStatusCardProps) => {
  const id = useId();
  const [title, subtitle] = statusLines(enabled, paused, held, defaultLevel, canSee);
  return (
    <div className="ui-panel p-4">
      {/* Named by what it shows, so voice control finds it by the visible text. */}
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-subtitle`}
        aria-disabled={disabled}
        onClick={() => {
          if (!disabled) onToggle(!enabled);
        }}
        className={cn(PLAIN_BUTTON, 'flex w-full items-center gap-3 aria-disabled:cursor-not-allowed')}
      >
        <PinBadge active={enabled && !held} />
        <span className="min-w-0 flex-1">
          <span id={`${id}-title`} className="block text-base font-medium text-foreground">
            {title}
          </span>
          <span id={`${id}-subtitle`} className="mt-0.5 block text-[13px] text-muted-foreground">
            {subtitle}
          </span>
        </span>
        <span
          aria-hidden
          className={cn(
            'relative h-6 w-11 shrink-0 rounded-full transition-colors',
            enabled ? 'bg-[#1161FE]' : 'bg-white/15',
            disabled && 'opacity-50',
          )}
        >
          <span
            className={cn(
              'absolute start-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform',
              enabled && 'translate-x-5 rtl:-translate-x-5',
            )}
          />
        </span>
      </button>
      <p className="mt-3.5 flex items-center gap-2 border-t border-border pt-3.5 text-xs text-muted-foreground">
        <Lock size={13} className="shrink-0" aria-hidden />
        Your exact location never leaves this device
      </p>
    </div>
  );
};
