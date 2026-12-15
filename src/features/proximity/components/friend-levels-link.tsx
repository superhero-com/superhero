import { ChevronRight, Users } from 'lucide-react';
import { Link } from 'react-router-dom';

import { formatAddress } from '@/utils/address';

import { FRIEND_LEVELS_PATH } from '../routes';
import type { FriendRow } from '../view';

/** Names shown before "and 3 more": the line has room for a few. */
const PREVIEW = 3;

function named(custom: readonly FriendRow[]): string {
  if (custom.length === 0) return 'Show a friend more or less';
  const shown = custom
    .slice(0, PREVIEW)
    .map(({ name, address }) => name ?? formatAddress(address, 6))
    .join(', ');
  return custom.length > PREVIEW ? `${shown} and ${custom.length - PREVIEW} more` : shown;
}

/** Opens the per-friend levels; names the first few friends who already have one. */
export const FriendLevelsLink = ({ custom }: { custom: readonly FriendRow[] }) => (
  <Link
    to={FRIEND_LEVELS_PATH}
    className="flex items-center gap-3 border-y border-border py-3 hover:bg-white/[0.03]"
  >
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted/60 text-foreground" aria-hidden>
      <Users size={19} />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] font-medium text-foreground">Different for some friends</span>
      <span className="block truncate text-[13px] text-muted-foreground">{named(custom)}</span>
    </span>
    {custom.length > 0 && <span className="text-sm text-muted-foreground">{custom.length}</span>}
    <ChevronRight size={20} className="shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
  </Link>
);
