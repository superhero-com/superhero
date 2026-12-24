import { useId } from 'react';

import { Hint, SectionTitle } from './components/common';
import { FriendLevelsLink } from './components/friend-levels-link';
import { HowItWorks } from './components/how-it-works-sheet';
import { LevelControl } from './components/level-control';
import { NearbyEmpty } from './components/nearby-empty';
import { NearbyGate, NearbyPage, type PageHeader } from './components/nearby-page';
import { NearbyPersonRow } from './components/nearby-person-row';
import { NearbyStatusCard } from './components/nearby-status-card';
import { SettingsHints } from './components/settings-hints';
import { useFriendsNearby } from './use-friends-nearby';

const HEADER: PageHeader = { title: 'Friends nearby', back: '/chat', backLabel: 'Back to chat' };

/** Everything that keeps sharing or alerts from working, one hint each. */
const NearbyHints = ({ nearby }: { nearby: ReturnType<typeof useFriendsNearby> }) => (
  <div aria-live="polite" className="mt-3 flex flex-col gap-3 empty:hidden">
    <SettingsHints nearby={nearby} onTurnOffEverywhere={() => nearby.setEnabled(false)} />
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
  </div>
);

// Settings change only through this page's controls: it reads nothing from its
// address, so no link can turn sharing on.
const NearbySettings = () => {
  const nearby = useFriendsNearby();
  const id = useId();
  return (
    <NearbyPage header={HEADER} nearby={nearby}>
      <NearbyStatusCard
        enabled={nearby.enabled}
        paused={nearby.suspended}
        held={nearby.sharingHeld}
        defaultLevel={nearby.defaultLevel}
        canSee={nearby.canSee.length}
        disabled={nearby.toggleDisabled}
        onToggle={nearby.setEnabled}
      />
      {nearby.error && <p role="alert" className="mt-3 text-sm text-error">{nearby.error}</p>}
      <NearbyHints nearby={nearby} />

      {nearby.enabled && nearby.nearby.length > 0 && (
        <section aria-labelledby={`${id}-nearby`}>
          <SectionTitle id={`${id}-nearby`} title="Nearby now" count={nearby.nearby.length} />
          <ul>
            {nearby.nearby.map((row) => <NearbyPersonRow key={row.address} row={row} />)}
          </ul>
        </section>
      )}
      {nearby.enabled && nearby.nearby.length === 0 && (
        <NearbyEmpty state={nearby.nearbyState} alerts={nearby.alertsOn} canSee={nearby.canSee} />
      )}

      <SectionTitle id={`${id}-level`} title="What friends see" />
      <LevelControl
        labelledBy={`${id}-level`}
        level={nearby.defaultLevel}
        disabled={nearby.editingDisabled}
        onChange={nearby.setDefaultLevel}
      />
      <FriendLevelsLink custom={nearby.custom} />
      <HowItWorks />
    </NearbyPage>
  );
};

const NearbyView = () => <NearbyGate header={HEADER} Content={NearbySettings} />;

export default NearbyView;
