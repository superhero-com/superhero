import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';
import { formatAddress } from '@/utils/address';

import { FRIEND_LEVEL_LABEL } from '../labels';
import type { FriendRow } from '../view';
import { FriendAvatar, PLAIN_BUTTON } from './common';

/**
 * One friend and what they see. A chip in blue marks a level of their own.
 * Named friends also show their address: two friends can share a public name.
 */
export const FriendLevelRow = ({ friend, disabled, onPress }: {
  friend: FriendRow;
  disabled: boolean;
  onPress: () => void;
}) => {
  const address = formatAddress(friend.address, 6);
  const changed = friend.override !== null;
  return (
    <li className="border-b border-border">
      <button
        type="button"
        onClick={onPress}
        aria-haspopup="dialog"
        className={cn(PLAIN_BUTTON, 'flex w-full items-center gap-3 py-2.5 hover:bg-white/[0.03]')}
      >
        <FriendAvatar address={friend.address} size={38} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium text-foreground">
            {friend.name ?? address}
          </span>
          {friend.name && (
            <span className="block truncate text-xs text-muted-foreground">{address}</span>
          )}
        </span>
        <span
          className={cn(
            'flex shrink-0 items-center gap-1 rounded-full py-1 pe-2 ps-2.5 text-[13px] font-medium',
            changed ? 'bg-[#1161FE]/20 text-blue-300' : 'bg-muted text-foreground',
            disabled && 'opacity-50',
          )}
        >
          <span className="sr-only">sees </span>
          {FRIEND_LEVEL_LABEL[friend.level]}
          <ChevronDown size={15} className={changed ? '' : 'text-muted-foreground'} aria-hidden />
        </span>
      </button>
    </li>
  );
};
