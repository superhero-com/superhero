import { useId } from 'react';
import { Search } from 'lucide-react';

import { SectionTitle } from './components/common';
import { FriendLevelRow } from './components/friend-level-row';
import { FriendLevelSheet } from './components/friend-level-sheet';
import { NearbyGate, NearbyPage, type PageHeader } from './components/nearby-page';
import { SettingsHints } from './components/settings-hints';
import { LEVEL_NOUN, PICK_HINT } from './labels';
import { FRIENDS_NEARBY_PATH } from './routes';
import { useNearbyFriendLevels } from './use-nearby-friend-levels';
import type { FriendRow } from './view';

const HEADER: PageHeader = {
  title: 'Different for some friends',
  back: FRIENDS_NEARBY_PATH,
  backLabel: 'Back to Friends nearby',
};

const FriendLevels = () => {
  const levels = useNearbyFriendLevels();
  const id = useId();
  const group = (key: string, title: string, friends: FriendRow[], count?: number) => (
    friends.length > 0 && (
      <section aria-labelledby={`${id}-${key}`}>
        <SectionTitle id={`${id}-${key}`} title={title} count={count} />
        <ul>
          {friends.map((friend) => (
            <FriendLevelRow
              key={friend.address}
              friend={friend}
              disabled={levels.editingDisabled}
              onPress={() => levels.openPicker(friend.address)}
            />
          ))}
        </ul>
      </section>
    )
  );

  return (
    <NearbyPage header={HEADER} nearby={levels}>
      <p className="text-sm leading-5 text-muted-foreground">
        Everyone else sees
        {' '}
        <strong className="font-medium text-foreground">{LEVEL_NOUN[levels.defaultLevel]}</strong>
        {'. '}
        {PICK_HINT[levels.defaultLevel]}
      </p>
      {levels.error && <p role="alert" className="mt-3 text-sm text-error">{levels.error}</p>}
      <div aria-live="polite" className="mt-3 flex flex-col gap-3 empty:hidden">
        <SettingsHints nearby={levels} />
      </div>
      <div className="chat-search mt-4">
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <input
          type="search"
          aria-label="Search friends"
          placeholder="Search friends"
          autoCapitalize="none"
          autoCorrect="off"
          value={levels.query}
          onChange={(event) => levels.setQuery(event.target.value)}
        />
      </div>

      {levels.friends.length === 0 && (
        <p className="mt-6 text-sm text-muted-foreground">
          No friends to show yet. Mutual follows who linked a chat key show up here.
        </p>
      )}
      {levels.noMatches && (
        <p className="mt-6 text-sm text-muted-foreground">No friends match your search.</p>
      )}
      {group('changed', 'Changed', levels.changed, levels.changed.length)}
      {group('same', 'Same as everyone', levels.same)}

      <FriendLevelSheet
        friend={levels.selected}
        defaultLevel={levels.defaultLevel}
        disabled={levels.editingDisabled}
        onPick={levels.pickLevel}
        onClose={levels.closePicker}
      />
    </NearbyPage>
  );
};

const FriendLevelsView = () => <NearbyGate header={HEADER} Content={FriendLevels} />;

export default FriendLevelsView;
