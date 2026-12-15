import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAtom } from 'jotai';

import { CONFIG } from '@/config';
import { useRoomSession } from '@/features/chat/hooks/useRoomSession';
import { nostrLinkStatusAtom } from '@/features/nostr-link/state';
import { useAccount } from '@/hooks';

import { nearbyChainReader } from './chain-reader';
import {
  type Access,
  getLocationAccess,
  getNotificationAccess,
  isLocationUnavailable,
  requestLocationAccess,
  requestNotificationAccess,
  subscribeLocationUnavailable,
} from './device';
import { normalizePubkey } from './friends';
import { useNearbyContext } from './NearbyProvider';
import type { Level } from './protocol';
import {
  applyEdit, observedValue, type Operation, SettingsTooLarge,
} from './settings';
import {
  canSeeRows, currentSettings, customRows, friendRows, nearbyRows,
} from './view';

/**
 * Whether friends can't verify us: they only accept the key linked on-chain,
 * so it is read where they read it. Asks about the active account, because the
 * shared link status also says 'done' after a dismissed prompt or a failed check.
 */
function useNeedsChatKeyLink(enabled: boolean) {
  const { activeAccount } = useAccount();
  const { pubkey } = useRoomSession();
  const [linkStatus, setLinkStatus] = useAtom(nostrLinkStatusAtom);
  const address = activeAccount ?? '';
  const { data, refetch } = useQuery({
    queryKey: ['nearby-own-link', CONFIG.NETWORK, address],
    queryFn: async () => ({ nostr: await nearbyChainReader().nostrLink(address) }),
    enabled: enabled && !!address,
  });
  useEffect(() => {
    if ((linkStatus === 'linked' || linkStatus === 'done') && enabled && address) void refetch();
  }, [address, enabled, linkStatus, refetch]);

  return {
    needsLink: data !== undefined && normalizePubkey(data.nostr) !== pubkey,
    promptLink: useCallback(() => setLinkStatus('prompt'), [setLinkStatus]),
  };
}

export interface FriendsNearbyOptions {
  /**
   * For a page that only edits levels, opened from the main one: it reads no
   * permissions, and syncs when it opens only if no sync has read the settings
   * yet, e.g. when a link opened it directly. Matches and the permission hints
   * stay empty.
   */
  settingsOnly?: boolean;
}

/**
 * While the settings aren't known: `loading` until the sync this page started
 * when it opened has finished, `unknown` once it has and failed.
 */
export type NearbySettingsState = 'known' | 'loading' | 'unknown';

/**
 * Everything the Friends nearby pages show and do. Only their own controls
 * change settings: nothing a link says does.
 */
export function useFriendsNearby({ settingsOnly = false }: FriendsNearbyOptions = {}) {
  const {
    available, ready, snapshot, foregroundArea, fixChecked, relayDown, failed, open, refresh,
    updateSettings,
  } = useNearbyContext();
  const { needsLink, promptLink } = useNeedsChatKeyLink(available);
  const { activeAccount } = useAccount();
  const address = activeAccount ?? null;
  const scope = useMemo(() => ({ address, updateSettings }), [address, updateSettings]);
  const currentScope = useRef<typeof scope | null>(null);
  useLayoutEffect(() => {
    currentScope.current = scope;
    return () => {
      currentScope.current = null;
    };
  }, [scope]);
  // Null until read, so no hint flashes while opening the page.
  const [locationAccess, setLocationAccess] = useState<Access | null>(null);
  const [notificationAccess, setNotificationAccess] = useState<Access | null>(null);
  const noFix = useSyncExternalStore(subscribeLocationUnavailable, isLocationUnavailable);
  // A change still being saved, shown at once: the service may be waiting on a sync over a slow
  // relay. Tied to the account, so a switch in the middle can't show it on the new one.
  const [draft, setDraft] = useState<{ scope: typeof scope; edit: Operation } | null>(null);
  const activeDraft = draft?.scope === scope ? draft : null;
  const saving = activeDraft !== null;
  // Read by `save` itself: two taps can land before a render shows the first one saving.
  const savesRunning = useRef(0);
  const [refreshes, setRefreshes] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const readDevice = useCallback(() => {
    if (settingsOnly) return;
    getLocationAccess().then(setLocationAccess, () => undefined);
    setNotificationAccess(getNotificationAccess());
  }, [settingsOnly]);

  // Re-read on return to the tab, e.g. from the browser's site settings.
  useEffect(() => {
    readDevice();
    const onVisibility = () => {
      if (!document.hidden) readDevice();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [readDevice]);

  const manualRefresh = useCallback(async () => {
    readDevice();
    setRefreshes((count) => count + 1);
    try {
      await refresh();
    } finally {
      setRefreshes((count) => count - 1);
    }
  }, [readDevice, refresh]);

  // The page opening is what starts friends nearby on this device.
  useEffect(() => {
    if (available) open();
  }, [available, open]);

  // Opening the page syncs, which a device holding no settings never does on its own. The
  // engine may still be loading then: this runs once it does. A refresh that has finished
  // without the settings failed, as reading them sets `syncedAt`.
  const [firstRead, setFirstRead] = useState<'pending' | 'done'>('pending');
  const [readOnOpen] = useState(() => !settingsOnly || snapshot?.syncedAt == null);
  useEffect(() => {
    if (!ready || !readOnOpen) return undefined;
    let current = true;
    setFirstRead('pending');
    void manualRefresh().finally(() => {
      if (current) setFirstRead('done');
    });
    return () => {
      current = false;
    };
  }, [ready, readOnOpen, manualRefresh]);

  const settings = useMemo(() => {
    const stored = currentSettings(snapshot);
    return activeDraft ? applyEdit(stored, activeDraft.edit) : stored;
  }, [activeDraft, snapshot]);
  const area = locationAccess === 'granted' ? foregroundArea : null;
  const friends = useMemo(
    () => friendRows(snapshot, Math.floor(Date.now() / 1000), area, settings),
    [snapshot, area, settings],
  );
  const nearby = useMemo(() => nearbyRows(friends), [friends]);
  const canSee = useMemo(() => canSeeRows(friends), [friends]);
  const custom = useMemo(() => customRows(friends), [friends]);
  // A device that never read the inbox doesn't know the settings other devices made: an edit
  // here would replace them all, per-friend levels included.
  const settingsKnown = snapshot?.syncedAt != null;
  const canDisable = settings.enabled || !!snapshot?.suspended;

  const save = useCallback(async (edit: Operation, at = Date.now()) => {
    if (currentScope.current !== scope) return;
    const switchingOff = edit.type === 'sharing' && !edit.enabled;
    // One change at a time, except switching off, which must never wait.
    if (savesRunning.current > 0 && !switchingOff) return;
    if (!settingsKnown && !(canDisable && switchingOff)) return;
    const pending = { scope, edit };
    savesRunning.current += 1;
    setDraft(pending);
    setError(null);
    try {
      await updateSettings({
        operation: edit,
        at,
        after: snapshot?.state.settings?.seq ?? 0,
        observed: observedValue(currentSettings(snapshot), edit),
      });
    } catch (failure) {
      if (currentScope.current === scope) {
        setError(failure instanceof SettingsTooLarge
          ? failure.message
          : "Couldn't update Friends nearby. Please try again.");
      }
    } finally {
      savesRunning.current -= 1;
      // Stored and in the snapshot by now, or failed: show what is stored.
      setDraft((current) => (current === pending ? null : current));
    }
  }, [canDisable, scope, settingsKnown, snapshot, updateSettings]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    const at = Date.now();
    if ((enabled && !settingsKnown) || currentScope.current !== scope) return;
    if (enabled) {
      const location = locationAccess === 'granted' ? 'granted' : await requestLocationAccess();
      setLocationAccess(location);
      // Without a fix there is no area to share or to match against.
      if (location !== 'granted' || currentScope.current !== scope) return;
    }
    await save({ type: 'sharing', enabled }, at);
  }, [locationAccess, save, scope, settingsKnown]);

  const allowLocation = useCallback(async () => {
    const access = await requestLocationAccess();
    setLocationAccess(access);
    if (access === 'granted') await refresh();
  }, [refresh]);

  const allowNotifications = useCallback(async () => {
    setNotificationAccess(await requestNotificationAccess());
  }, []);

  const setDefaultLevel = useCallback((level: Level) => save({ type: 'default', level }), [save]);

  /** `null` puts the friend back on the default level. */
  const setFriendLevel = useCallback(
    (friend: string, level: Level | null) => save({ type: 'friend', address: friend, level }),
    [save],
  );

  const locationMissing = locationAccess !== null && locationAccess !== 'granted';
  const locationUnavailable = settings.enabled && locationAccess === 'granted' && noFix;

  let settingsState: NearbySettingsState = 'known';
  if (!settingsKnown) settingsState = firstRead === 'pending' ? 'loading' : 'unknown';

  let sharingHeld: 'location' | 'link' | null = null;
  if (settings.enabled && (locationMissing || locationUnavailable)) sharingHeld = 'location';
  else if (settings.enabled && needsLink) sharingHeld = 'link';

  let nearbyState: 'checking' | 'none' | 'unknown' = 'checking';
  if (area) nearbyState = 'none';
  else if (locationMissing || (locationAccess !== null && fixChecked)) nearbyState = 'unknown';

  return {
    available,
    /** False until the stored state has been read. */
    loaded: snapshot !== null,
    failed,
    /**
     * The settings can't be changed until a sync has read them from the inbox:
     * another device may have made some.
     */
    settingsState,
    enabled: settings.enabled,
    /**
     * Sharing is on, yet nothing goes out from here: without location there is
     * no area to send, and friends drop cards from a chat key that isn't linked.
     */
    sharingHeld,
    /**
     * What "Nearby now" says while nobody matches: `none` only against an area
     * from this session; `unknown` once the check finished without one.
     */
    nearbyState,
    /**
     * Whether a match would alert: notifications allowed, location to match
     * with, and a linked chat key, without which friends send us no cards.
     */
    alertsOn: notificationAccess === 'granted' && locationAccess === 'granted' && !needsLink,
    defaultLevel: settings.default_level,
    friends,
    nearby,
    /** Friends who get an area from us while sharing is on. */
    canSee,
    /** Friends with a level of their own, by name. */
    custom,
    relayDown,
    locationBlocked: locationAccess === 'denied',
    locationUnsupported: locationAccess === 'unsupported',
    /** Sharing is on, but this page may not read the location: a one-time grant ran out. */
    locationExpired: settings.enabled && locationAccess === 'undetermined',
    /** Sharing is on and allowed, but the device has no fix to give, e.g. location is off. */
    locationUnavailable,
    needsLink,
    /** Sharing is on, but matches can't notify. */
    notificationsOff:
      settings.enabled && notificationAccess !== null && notificationAccess !== 'granted',
    /** Only the browser's site settings can turn notifications back on. */
    notificationsBlocked: notificationAccess === 'denied',
    notificationsUnsupported: notificationAccess === 'unsupported',
    /** Saving a change, or the settings aren't known yet. */
    editingDisabled: saving || !settingsKnown || !!snapshot?.suspended,
    toggleDisabled: !settings.enabled && (!settingsKnown || saving),
    suspended: !!snapshot?.suspended,
    oversized: !!snapshot?.oversized,
    outboxError: snapshot?.outboxError,
    saving,
    refreshing: refreshes > 0,
    error,
    allowLocation,
    allowNotifications,
    promptLink,
    setEnabled,
    setDefaultLevel,
    setFriendLevel,
    refresh: manualRefresh,
  };
}
