import type { useFriendsNearby } from '../use-friends-nearby';
import { Hint } from './common';

/**
 * What keeps the settings from being read or changed, for both Friends nearby
 * pages. With `onTurnOffEverywhere` (the main page) a paused device offers to
 * turn sharing off on every device; without it, the hint points there.
 */
export const SettingsHints = ({ nearby, onTurnOffEverywhere }: {
  nearby: Pick<
    ReturnType<typeof useFriendsNearby>,
    'settingsState' | 'relayDown' | 'suspended' | 'oversized' | 'outboxError'
  >;
  onTurnOffEverywhere?: () => void;
}) => {
  let settings: string | null = null;
  if (nearby.settingsState === 'loading') settings = 'Loading your settings…';
  else if (nearby.settingsState === 'unknown') {
    settings = "Can't load your settings from the Friends nearby server yet, so they can't be changed. Refresh to try again.";
  } else if (nearby.relayDown) {
    settings = "Can't reach the Friends nearby server right now. Superhero keeps trying.";
  }
  return (
    <>
      {nearby.suspended && (onTurnOffEverywhere ? (
        <Hint
          text="Sharing paused on this device because it couldn't verify your latest settings. Turn sharing on again to resume."
          action="Turn off for all devices"
          onAction={onTurnOffEverywhere}
        />
      ) : (
        <Hint text="Sharing is paused on this device, so levels can't be changed here. Turn sharing on again on the Friends nearby page." />
      ))}
      {settings && <Hint text={settings} />}
      {nearby.oversized && (
        <Hint text="Your custom sharing levels are saved on this device only. Reset some friends to the default before turning sharing back on." />
      )}
      {nearby.outboxError && (
        <Hint text={nearby.outboxError === 'corrupt'
          ? 'Some pending updates are damaged. Check your sharing settings on your other devices.'
          : "Some pending updates couldn't be read. Superhero will retry."}
        />
      )}
    </>
  );
};
