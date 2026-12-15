import { useMemo, useState } from 'react';

import type { Level } from './protocol';
import { useFriendsNearby } from './use-friends-nearby';
import { friendLevelGroups } from './view';

/**
 * The "Different for some friends" page: every friend's level, those with a
 * level of their own first, a search over name and address, and the picker for
 * one friend's level.
 */
export function useNearbyFriendLevels() {
  const nearby = useFriendsNearby({ settingsOnly: true });
  const { friends, editingDisabled, setFriendLevel } = nearby;
  const [query, setQuery] = useState('');
  const groups = useMemo(() => friendLevelGroups(friends, query), [friends, query]);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  const selected = friends.find(({ address }) => address === selectedAddress) ?? null;
  // A friend who is gone, e.g. unfollowed, closes their picker for good.
  if (selectedAddress !== null && !selected) setSelectedAddress(null);

  return {
    ...nearby,
    ...groups,
    /** There are friends, but none match the search. */
    noMatches: friends.length > 0 && groups.changed.length + groups.same.length === 0,
    query,
    setQuery,
    /** Whose picker is open. */
    selected,
    openPicker: setSelectedAddress,
    closePicker: () => setSelectedAddress(null),
    /** `null` puts the friend back on the default level. */
    pickLevel: (level: Level | null) => {
      if (!selected || editingDisabled) return;
      void setFriendLevel(selected.address, level);
      setSelectedAddress(null);
    },
  };
}
