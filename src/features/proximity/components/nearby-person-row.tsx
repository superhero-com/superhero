import { MapPin, MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { formatAddress } from '@/utils/address';

import type { NearbyRow } from '../view';
import { FriendAvatar } from './common';

/** A friend near us right now: who, how close, and a way to say hi. */
export const NearbyPersonRow = ({ row }: { row: NearbyRow }) => {
  const address = formatAddress(row.address, 6);
  const name = row.name ?? address;
  return (
    <li className="flex items-center gap-3 border-b border-border py-3">
      <FriendAvatar address={row.address} size={44} />
      <div className="min-w-0 flex-1">
        <Link
          to={`/users/${row.address}`}
          className="block truncate text-[15px] font-medium text-foreground hover:underline"
        >
          {name}
        </Link>
        {row.name && <p className="truncate text-xs text-muted-foreground">{address}</p>}
        <span
          className={cn(
            'mt-1 inline-flex items-center gap-1 rounded-full py-0.5 pe-2 ps-1.5 text-xs font-medium',
            // Country is the loosest match: shown, but not in the "near you" green.
            row.match === 'country'
              ? 'bg-muted text-muted-foreground'
              : 'bg-emerald-500/15 text-emerald-400',
          )}
        >
          <MapPin size={12} aria-hidden />
          {row.place}
        </span>
      </div>
      {/* Their chat key was verified on-chain, so it opens the chat without a lookup. */}
      <Button asChild variant="outline" className="shrink-0 rounded-full bg-transparent">
        <Link to={`/chat/dm/${row.pubkey}`} aria-label={`Message ${name}`}>
          <MessageCircle aria-hidden />
          Message
        </Link>
      </Button>
    </li>
  );
};
