import {
  createContext, type ReactNode, useContext, useEffect, useMemo, useState,
} from 'react';

import { formatAddress } from '@/utils/address';

import { type Access, getLocationAccess } from './device';
import { MATCH_PLACE } from './labels';
import type { OwnArea } from './protocol';
import type { NearbySnapshot } from './service';
import type { NearbyRow } from './view';

/**
 * In order of precedence:
 * - `locked`: chat is locked, and friends nearby pauses with it.
 * - `loading`: the stored state isn't read yet.
 * - `paused`: sharing was paused on this device for safety; only the page can resume it.
 * - `off`: sharing is off, so nobody is matched.
 * - `location`: sharing is on, but this page may not read the location.
 * - `checking`: the permission or this session's area is still being read.
 * - `unknown`: done looking, but there is no area to match against (relay down, no fix).
 * - `none` / `nearby`: nobody, or someone, is near our current area.
 */
export type NearbyStatus =
  | 'locked'
  | 'loading'
  | 'paused'
  | 'off'
  | 'location'
  | 'checking'
  | 'unknown'
  | 'none'
  | 'nearby';

export interface NearbySummary {
  /** Whether to show the entry points at all: friends nearby is configured, with an account. */
  available: boolean;
  status: NearbyStatus;
  /** Friends near right now, closest first. */
  nearby: readonly NearbyRow[];
  /** One line for the entry point, e.g. "maria.chain and 1 other nearby". */
  text: string;
  /** Sharing is on and nothing is known to stop matches: the chat list has its Nearby tab. */
  canMatch: boolean;
  /** Worth a row above the chats: someone is near, or something needs a look. */
  showInChat: boolean;
}

const TEXT: Record<Exclude<NearbyStatus, 'nearby'>, string> = {
  locked: 'Unlock chat to see friends near you',
  loading: 'Mutual follows near you',
  paused: 'Paused on this device',
  off: 'Off · Turn on to see friends near you',
  location: 'Allow location to see friends near you',
  checking: 'Checking who’s near…',
  unknown: 'Can’t tell who’s near right now',
  none: 'No friends nearby right now',
};

const CAN_MATCH: readonly NearbyStatus[] = ['checking', 'unknown', 'none', 'nearby'];
const IN_CHAT: readonly NearbyStatus[] = ['locked', 'paused', 'off', 'location', 'unknown', 'nearby'];

/** "maria.chain is in your neighborhood", "maria.chain and 2 others nearby". */
function whoIsNear([first, ...rest]: readonly NearbyRow[]): string {
  const name = first.name ?? formatAddress(first.address, 6);
  if (rest.length === 0) return `${name} is ${MATCH_PLACE[first.match]}`;
  return `${name} and ${rest.length} other${rest.length === 1 ? '' : 's'} nearby`;
}

/**
 * Whether this page may read the location, read passively while `watching`:
 * now, on each return to the tab and after every `trigger` change, e.g. right
 * after the page asked for it and switched sharing on. Null until known.
 */
function useLocationAccess(watching: boolean, trigger: unknown): Access | null {
  const [access, setAccess] = useState<Access | null>(null);
  useEffect(() => {
    if (!watching) {
      setAccess(null);
      return undefined;
    }
    let current = true;
    const read = () => {
      if (document.hidden) return;
      getLocationAccess().then((next) => {
        if (current) setAccess(next);
      }, () => undefined);
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', read);
    };
  }, [watching, trigger]);
  return watching ? access : null;
}

const NearbySummaryContext = createContext<NearbySummary | null>(null);

export interface NearbySummaryProviderProps {
  available: boolean;
  locked: boolean;
  /** This account never used friends nearby on this device: nothing runs that could tell more. */
  unused: boolean;
  snapshot: NearbySnapshot | null;
  foregroundArea: OwnArea | null;
  fixChecked: boolean;
  /** Matches friends; null until the engine has loaded, which only accounts that use it do. */
  nearbyNow: ((snapshot: NearbySnapshot, own: OwnArea) => NearbyRow[]) | null;
  children: ReactNode;
}

/**
 * Who is near right now, computed once for every entry point (own profile, chat
 * list) from what `NearbyProvider` already holds. It is handed no way to sync or
 * save, so an account that never opens the page never dials the relay.
 */
export const NearbySummaryProvider = ({
  available, locked, unused, snapshot, foregroundArea, fixChecked, nearbyNow, children,
}: NearbySummaryProviderProps) => {
  const sharing = available && !locked && !!snapshot?.state.settings?.enabled;
  const access = useLocationAccess(sharing, snapshot);
  const area = access === 'granted' ? foregroundArea : null;
  const nearby = useMemo(
    () => (sharing && area && nearbyNow ? nearbyNow(snapshot!, area) : []),
    [area, nearbyNow, sharing, snapshot],
  );

  let status: NearbyStatus;
  if (locked) status = 'locked';
  else if (unused) status = 'off';
  else if (!snapshot) status = 'loading';
  else if (snapshot.suspended) status = 'paused';
  else if (!sharing) status = 'off';
  else if (access === null) status = 'checking';
  else if (access !== 'granted') status = 'location';
  else if (!area) status = fixChecked ? 'unknown' : 'checking';
  else status = nearby.length > 0 ? 'nearby' : 'none';

  const value = useMemo<NearbySummary>(() => ({
    available,
    status,
    nearby,
    text: status === 'nearby' ? whoIsNear(nearby) : TEXT[status],
    canMatch: available && CAN_MATCH.includes(status),
    showInChat: available && IN_CHAT.includes(status),
  }), [available, nearby, status]);
  return <NearbySummaryContext.Provider value={value}>{children}</NearbySummaryContext.Provider>;
};

/** The summary for an entry point. Never syncs or saves; see `NearbySummaryProvider`. */
export function useNearbySummary(): NearbySummary {
  const summary = useContext(NearbySummaryContext);
  if (!summary) throw new Error('useNearbySummary must be used within NearbyProvider');
  return summary;
}
