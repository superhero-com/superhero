import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, LockKeyhole, MapPin, RefreshCw,
} from 'lucide-react';

import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import Identicon from '@/components/Identicon';
import Spinner from '@/components/Spinner';
import { Button } from '@/components/ui/button';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useRoomSession } from '@/features/chat/hooks/useRoomSession';
import { useAccount } from '@/hooks';
import { formatAddress } from '@/utils/address';

import { isNearbyConfigured } from './config';
import { type Level, LEVELS } from './protocol';
import { useFriendsNearby } from './use-friends-nearby';
import type { FriendRow } from './view';

const LEVEL_LABEL: Record<Level, string> = {
  off: 'Off',
  country: 'Country',
  city: 'City',
  neighborhood: 'Neighborhood',
};

const LEVEL_HINT: Record<Level, string> = {
  off: 'Nothing, unless you pick a friend below',
  country: 'Only the country',
  city: 'An area about 20 km across',
  neighborhood: 'An area about 2 km across',
};

const INTRO = 'Find out when you and a friend are in the same country, city or neighborhood.';

const friendName = (friend: FriendRow) => friend.name ?? formatAddress(friend.address, 6);

const Hint = ({ text, action, onAction }: {
  text: string;
  action?: string;
  onAction?: () => void;
}) => (
  <div className="ui-panel flex flex-col items-start gap-2 p-3 text-sm text-muted-foreground">
    <p>{text}</p>
    {action && onAction && (
      <Button variant="outline" size="sm" onClick={onAction}>{action}</Button>
    )}
  </div>
);

const SectionTitle = ({ id, children }: { id?: string; children: string }) => (
  <h2 id={id} className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
    {children}
  </h2>
);

/** `aria-disabled`, not `disabled`: a control disabled while it saves would lose the focus. */
const FriendLevel = ({
  friend, defaultLevel, disabled, onPick,
}: {
  friend: FriendRow;
  defaultLevel: Level;
  disabled: boolean;
  onPick: (level: Level | null) => void;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <Select
      value={friend.override ?? 'default'}
      open={open && !disabled}
      onOpenChange={(next) => setOpen(next && !disabled)}
      onValueChange={(value) => {
        if (!disabled) onPick(value === 'default' ? null : value as Level);
      }}
    >
      <SelectTrigger
        className="w-auto min-w-40 gap-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-label={`What ${friendName(friend)} sees`}
        aria-disabled={disabled}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="default">{`Default (${LEVEL_LABEL[defaultLevel]})`}</SelectItem>
        {LEVELS.map((level) => (
          <SelectItem key={level} value={level}>{LEVEL_LABEL[level]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const NearbySettings = () => {
  const nearby = useFriendsNearby();
  const ids = useId();
  if (nearby.failed) {
    return <p role="alert">Couldn’t load Friends nearby. Reload the page to try again.</p>;
  }
  if (!nearby.loaded) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="h-16 w-16" />
      </div>
    );
  }

  return (
    <>
      <div className="ui-panel flex items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p id={`${ids}-share`} className="font-medium text-foreground">Share my area with friends</p>
          <p id={`${ids}-share-hint`} className="mt-0.5 text-sm text-muted-foreground">
            Mutual follows see roughly where you are. Your exact location never leaves this device.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={nearby.enabled}
          aria-labelledby={`${ids}-share`}
          aria-describedby={`${ids}-share-hint`}
          aria-disabled={nearby.toggleDisabled}
          onClick={() => {
            if (!nearby.toggleDisabled) nearby.setEnabled(!nearby.enabled);
          }}
          className="relative h-6 w-11 shrink-0 rounded-full bg-muted transition-colors aria-checked:bg-primary aria-disabled:opacity-50"
        >
          <span
            aria-hidden
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${nearby.enabled ? 'translate-x-5' : ''}`}
          />
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status">
          {nearby.saving && 'Saving…'}
          {!nearby.saving && nearby.refreshing && 'Checking for updates…'}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="aria-disabled:opacity-50"
          aria-disabled={nearby.refreshing}
          onClick={() => {
            if (!nearby.refreshing) void nearby.refresh();
          }}
        >
          <RefreshCw className={`h-4 w-4 ${nearby.refreshing ? 'animate-spin' : ''}`} aria-hidden />
          Refresh
        </Button>
      </div>

      {nearby.error && <p role="alert" className="mt-2 text-sm text-error">{nearby.error}</p>}

      <div aria-live="polite" className="mt-2 flex flex-col gap-2">
        {nearby.suspended && (
          <Hint
            text="Sharing paused on this device because it couldn't verify your latest settings. Turn sharing on again to resume."
            action="Turn off for all devices"
            onAction={() => nearby.setEnabled(false)}
          />
        )}
        {nearby.oversized && (
          <Hint text="Your custom sharing levels are saved on this device only. Reset some friends to the default before turning sharing back on." />
        )}
        {nearby.outboxError && (
          <Hint text={nearby.outboxError === 'corrupt'
            ? 'Some pending updates are damaged. Check your sharing settings on your other devices.'
            : "Some pending updates couldn't be read. Superhero will retry."}
          />
        )}
        {nearby.locationUnsupported && (
          <Hint text="This browser can't tell Superhero your location." />
        )}
        {nearby.locationBlocked && (
          <Hint text="Location is blocked for this site, so Superhero can't tell which area you are in. Allow it in your browser's site settings." />
        )}
        {nearby.locationExpired && (
          <Hint
            text="Superhero isn't allowed to read your location in this browser yet, so friends won't see your area from this device."
            action="Allow location"
            onAction={() => nearby.allowLocation()}
          />
        )}
        {nearby.locationUnavailable && (
          <Hint
            text="Superhero can't find your location, so friends don't see your area. Check that location is on for this device."
            action="Try again"
            onAction={() => nearby.refresh()}
          />
        )}
        {nearby.enabled && nearby.needsLink && (
          <Hint
            text="Friends can't see you yet: your chat key isn't linked to this account."
            action="Link chat key"
            onAction={nearby.promptLink}
          />
        )}
        {nearby.notificationsOff && (
          nearby.notificationsUnsupported || nearby.notificationsBlocked ? (
            <Hint
              text={nearby.notificationsUnsupported
                ? "This browser can't show notifications here, so friends nearby only show up on this page. On an iPhone or iPad, add Superhero to the Home Screen first."
                : "Notifications are blocked for this site, so friends nearby only show up on this page. Allow them in your browser's site settings."}
            />
          ) : (
            <Hint
              text="Notifications are off, so friends nearby only show up on this page."
              action="Allow notifications"
              onAction={() => nearby.allowNotifications()}
            />
          )
        )}
        {nearby.settingsUnknown ? !nearby.refreshing && (
          <Hint text="Can't load your settings from the Friends nearby server yet, so they can't be changed. Refresh to try again." />
        ) : nearby.relayDown && (
          <Hint text="Can't reach the Friends nearby server right now. Superhero keeps trying." />
        )}
      </div>

      {nearby.enabled && (
        <section aria-labelledby={`${ids}-nearby`}>
          <SectionTitle id={`${ids}-nearby`}>Nearby now</SectionTitle>
          {nearby.nearby.length === 0 ? (
            <p className="text-sm text-muted-foreground">No friends nearby right now.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {nearby.nearby.map((friend) => (
                <li key={friend.address} className="ui-panel flex items-center gap-3 p-3">
                  <Identicon address={friend.address} size={36} />
                  <div className="min-w-0 flex-1">
                    <Link to={`/users/${friend.address}`} className="block truncate text-sm font-semibold">
                      {friendName(friend)}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">{friend.place}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <fieldset className="min-w-0">
        <legend className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          What friends see
        </legend>
        <div className="ui-panel flex flex-col">
          {LEVELS.map((level) => (
            <label
              key={level}
              htmlFor={`${ids}-level-${level}`}
              className="flex cursor-pointer items-center gap-3 border-b border-border/50 px-4 py-3 last:border-b-0"
            >
              {/* appearance-auto undoes base.scss's appearance: none, which hides the checked state */}
              <input
                id={`${ids}-level-${level}`}
                type="radio"
                name={`${ids}-default`}
                value={level}
                checked={nearby.defaultLevel === level}
                onChange={() => {
                  if (!nearby.editingDisabled) nearby.setDefaultLevel(level);
                }}
                aria-disabled={nearby.editingDisabled}
                aria-describedby={`${ids}-hint-${level}`}
                className="h-4 w-4 appearance-auto accent-[hsl(var(--primary))] aria-disabled:opacity-50"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-foreground">{LEVEL_LABEL[level]}</span>
                <span id={`${ids}-hint-${level}`} className="block text-sm text-muted-foreground">
                  {LEVEL_HINT[level]}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <section aria-labelledby={`${ids}-friends`}>
        <SectionTitle id={`${ids}-friends`}>Friends</SectionTitle>
        <p className="mb-2 text-sm text-muted-foreground">
          Mutual follows who linked a chat key. Pick a level to give one of them a different one.
        </p>
        {nearby.friends.length === 0 ? (
          <p className="text-sm text-muted-foreground">No friends to show yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {nearby.friends.map((friend) => (
              <li key={friend.address} className="ui-panel flex items-center gap-3 p-3">
                <Identicon address={friend.address} size={36} />
                <div className="min-w-0 flex-1">
                  <Link to={`/users/${friend.address}`} className="block truncate text-sm font-semibold">
                    {friendName(friend)}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {friend.override === null
                      ? `${LEVEL_LABEL[friend.level]} (default)`
                      : LEVEL_LABEL[friend.level]}
                  </p>
                </div>
                <FriendLevel
                  friend={friend}
                  defaultLevel={nearby.defaultLevel}
                  disabled={nearby.editingDisabled}
                  onPick={(level) => nearby.setFriendLevel(friend.address, level)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
};

const NearbyContent = () => {
  const { activeAccount } = useAccount();
  const session = useRoomSession();
  if (!isNearbyConfigured()) {
    return <p className="text-sm text-muted-foreground">Friends nearby isn’t available on this site.</p>;
  }
  if (!activeAccount) {
    return (
      <div className="ui-panel flex flex-col items-start gap-3 p-4">
        <p className="text-sm text-muted-foreground">
          {INTRO}
          {' '}
          Connect an account to start.
        </p>
        <ConnectWalletButton />
      </div>
    );
  }
  if (!session.isUnlocked) {
    return (
      <div className="ui-panel flex flex-col items-start gap-3 p-4">
        <p className="text-sm text-muted-foreground">
          {INTRO}
          {' '}
          Friends nearby pauses while chat is locked. Unlock chat to choose what each friend sees.
        </p>
        <Button disabled={!session.canUnlock || session.isUnlocking} onClick={session.unlock}>
          <LockKeyhole className="h-4 w-4" aria-hidden />
          {session.isUnlocking ? 'Unlocking…' : 'Unlock chat'}
        </Button>
        {session.error && <p role="alert" className="text-sm text-error">{session.error.message}</p>}
      </div>
    );
  }
  // Keyed, so nothing of one account's page carries over to the next.
  return <NearbySettings key={activeAccount} />;
};

const NearbyView = () => (
  <div className="ui-page chat-page chat-detail-page">
    <header className="mb-4 flex items-center gap-2">
      <Link to="/chat" aria-label="Back to chat" className="text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-5 w-5" />
      </Link>
      <MapPin className="h-5 w-5 text-primary" aria-hidden />
      <h1 className="ui-page-title">Friends nearby</h1>
    </header>
    <NearbyContent />
  </div>
);

export default NearbyView;
