import { useMemo } from 'react';
import * as jdenticon from 'jdenticon';
import { MapPin } from 'lucide-react';

import { JDENTICON_CONFIG } from '@/components/AddressAvatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { trustedHtml } from '@/utils/trustedTypes';

/** Undoes base.scss's look for bare buttons: capitals, and a lift on hover. */
export const PLAIN_BUTTON = 'rounded-none text-start font-normal normal-case tracking-normal '
  + 'hover:transform-none hover:shadow-none';

/**
 * A friend's identicon, drawn here. `AddressAvatar` would ask the API for their
 * picture, and asking only for the friends nearby would tell it who they are.
 */
export const FriendAvatar = ({ address, size }: { address: string; size: number }) => {
  const svg = useMemo(
    () => trustedHtml(jdenticon.toSvg(address, size, JDENTICON_CONFIG)),
    [address, size],
  );
  return (
    <span
      aria-hidden
      className="block shrink-0 overflow-hidden rounded-full border border-white/15 [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
};

/** Overlapping identicons of the first `max` people. */
export const StackedAvatars = ({ people, max = 3, size = 24 }: {
  people: readonly { address: string }[];
  max?: number;
  size?: number;
}) => (
  <span className="flex shrink-0" aria-hidden>
    {people.slice(0, max).map(({ address }, index) => (
      <span
        key={address}
        className="rounded-full border-2 border-background bg-background"
        style={{ marginInlineStart: index === 0 ? 0 : -Math.round(size / 3) }}
      >
        <FriendAvatar address={address} size={size} />
      </span>
    ))}
  </span>
);

/** The pin in a circle that marks friends nearby; green while it works. */
export const PinBadge = ({ active, className }: { active: boolean; className?: string }) => (
  <span
    aria-hidden
    className={cn(
      'grid h-10 w-10 shrink-0 place-items-center rounded-full',
      active ? 'bg-emerald-500/15 text-emerald-400' : 'bg-muted text-muted-foreground',
      className,
    )}
  >
    <MapPin size={20} />
  </span>
);

/** Small caps section heading, with an optional count chip. */
export const SectionTitle = ({ id, title, count }: {
  id?: string;
  title: string;
  count?: number;
}) => (
  <div className="mb-2 mt-7 flex items-center gap-2">
    <h2 id={id} className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {title}
    </h2>
    {count !== undefined && (
      <span className="rounded-full bg-muted px-2 py-px text-[11px] text-foreground">{count}</span>
    )}
  </div>
);

/** A muted explanation, with an optional action under it. */
export const Hint = ({ text, action, onAction }: {
  text: string;
  action?: string;
  onAction?: () => void;
}) => (
  <div className="flex flex-col items-start gap-2 rounded-xl bg-muted/40 px-4 py-3 text-sm leading-5 text-muted-foreground">
    <p>{text}</p>
    {action && onAction && (
      <Button
        variant="outline"
        size="sm"
        className="rounded-full font-semibold normal-case tracking-normal text-foreground"
        onClick={onAction}
      >
        {action}
      </Button>
    )}
  </div>
);
