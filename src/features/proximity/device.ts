import { notificationsWorker } from '@/features/notifications/notifications-worker';

import type { Fix } from './area';
import { MATCH_PLACE, type NearbyLevel } from './labels';
import type { Level } from './protocol';
import { FRIENDS_NEARBY_PATH } from './routes';

/**
 * 'unsupported': the browser has no such API here, e.g. notifications on iOS
 * outside the home screen.
 */
export type Access = 'granted' | 'denied' | 'undetermined' | 'unsupported';

const FIX_MAX_AGE_MS = 5 * 60 * 1000;
const FIX_TIMEOUT_MS = 20_000;

/**
 * Whether this page got a fix. A one-time grant, as Firefox and Safari give,
 * reads as 'prompt' while it lasts.
 */
let fixed = false;

/** Whether the last fix failed for want of one, e.g. with location off on the device. */
let unavailable = false;
const unavailableListeners = new Set<() => void>();

function setUnavailable(next: boolean) {
  if (next === unavailable) return;
  unavailable = next;
  unavailableListeners.forEach((listener) => listener());
}

export const isLocationUnavailable = () => unavailable;

export function subscribeLocationUnavailable(listener: () => void): () => void {
  unavailableListeners.add(listener);
  return () => {
    unavailableListeners.delete(listener);
  };
}

const geolocation = (): Geolocation | undefined => (
  typeof navigator === 'undefined' ? undefined : navigator.geolocation
);

/** The site permission; null without the Permissions API, where a fix is the only answer. */
async function permissionState(): Promise<PermissionState | null> {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state;
  } catch {
    return null;
  }
}

export async function getLocationAccess(): Promise<Access> {
  if (!geolocation()) return 'unsupported';
  const state = await permissionState();
  if (state === 'granted' || state === 'denied') return state;
  return fixed ? 'granted' : 'undetermined';
}

/**
 * How finely the permission lets us share, for the service. Browsers give
 * precise fixes once allowed; each fix's accuracy then decides its area.
 */
export async function getLocationPrecision(): Promise<Level | 'denied' | 'unavailable'> {
  const access = await getLocationAccess();
  if (access === 'denied') return 'denied';
  return access === 'granted' ? 'neighborhood' : 'unavailable';
}

/**
 * While `prompting`, no timer of ours runs: the prompt may stay open for as
 * long as someone takes to answer, a time the browser's own timeout leaves out.
 * Otherwise ours guards against a browser that never answers.
 */
function position(highAccuracy: boolean, prompting = false): Promise<Fix | 'denied' | null> {
  const api = geolocation();
  if (!api) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = prompting ? undefined : setTimeout(() => resolve(null), FIX_TIMEOUT_MS);
    api.getCurrentPosition(
      ({ coords }) => {
        clearTimeout(timer);
        fixed = true;
        setUnavailable(false);
        resolve({
          lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy ?? null,
        });
      },
      (error) => {
        clearTimeout(timer);
        if (error.code === error.POSITION_UNAVAILABLE) setUnavailable(true);
        resolve(error.code === error.PERMISSION_DENIED ? 'denied' : null);
      },
      { enableHighAccuracy: highAccuracy, maximumAge: FIX_MAX_AGE_MS, timeout: FIX_TIMEOUT_MS },
    );
  });
}

/** Asks for location, on a tap: a browser shows its prompt only when the page asks for a fix. */
export async function requestLocationAccess(): Promise<Access> {
  if ((await position(false, true)) === 'denied') {
    // A prompt closed without an answer fails as a refusal does, but asks again next time.
    return (await permissionState()) === 'prompt' ? 'undetermined' : 'denied';
  }
  return getLocationAccess();
}

/**
 * A fix just precise enough for `level`, or null without permission or a fix
 * within 20 seconds. Never prompts: only {@link requestLocationAccess} does.
 */
export async function currentFix(level: Level): Promise<Fix | null> {
  if (level === 'off' || (await getLocationAccess()) !== 'granted') return null;
  const fix = await position(level === 'neighborhood');
  return fix === 'denied' ? null : fix;
}

export function getNotificationAccess(): Access {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  const { permission } = Notification;
  return permission === 'default' ? 'undetermined' : permission;
}

/** Must run on a tap, or the browser refuses to ask. */
export async function requestNotificationAccess(): Promise<Access> {
  if (getNotificationAccess() === 'unsupported') return 'unsupported';
  await Notification.requestPermission();
  return getNotificationAccess();
}

export function noticeText(level: NearbyLevel, name: string) {
  return { title: 'Friend nearby', body: `${name} is ${MATCH_PLACE[level]}` };
}

/**
 * Shows a match as an OS notification, which a tap opens on the Friends nearby
 * page. Through the push worker, as Android's Chrome shows notifications only
 * through a worker; it has no fetch handler, so it sees none of the origin's requests.
 */
export async function showNearbyNotice(
  level: NearbyLevel,
  name: string,
  isCurrent?: () => boolean,
): Promise<void> {
  if (getNotificationAccess() !== 'granted') throw new Error('Notifications disabled');
  const registration = await notificationsWorker();
  if (isCurrent?.() === false) throw new Error('Nearby notification no longer eligible');
  const { title, body } = noticeText(level, name);
  await registration.showNotification(title, {
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: FRIENDS_NEARBY_PATH },
  });
}
