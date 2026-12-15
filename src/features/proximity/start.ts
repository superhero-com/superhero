import { CONFIG } from '@/config';
import { formatAddress } from '@/utils/address';

import { currentFix, getLocationPrecision, showNearbyNotice } from './device';
import type { OwnArea } from './protocol';
import { cleanPublicName } from './public-name';
import { friendRevocations } from './revocations';
import { ACTIVE_TICK_MS, NearbyRunner } from './runner';
import type { NearbySnapshot } from './service';
import { createNearbyService } from './session';

/** A return to the tab this soon after a round reads nothing new: rapid tab switching. */
export const RETURN_AFTER_MS = 60 * 1000;

export interface NearbyStart {
  address: string;
  pubkey: string;
  /** False once the page no longer runs friends nearby for this account. */
  isCurrent(): boolean;
  /** As the runner reports it, see `RunnerDeps.onSnapshot`. */
  onSnapshot(
    snapshot: NearbySnapshot,
    healthy: boolean,
    foregroundArea: OwnArea | null,
    fixChecked: boolean,
  ): void;
}

/**
 * Runs friends nearby for one account while the page is visible: syncs the
 * inbox on a timer and on every return to the tab, takes a fix when sharing is
 * on, and shows matches as notifications. The provider loads this module only
 * for an account that uses the feature, so the engine, its crypto and the S2
 * cells stay out of everyone else's page.
 */
export function startNearby({
  address, pubkey, isCurrent, onSnapshot,
}: NearbyStart) {
  const revocations = friendRevocations(CONFIG.NETWORK, address);
  const service = createNearbyService({
    address,
    pubkey,
    permission: getLocationPrecision,
    notify: (notice, friend) => showNearbyNotice(
      notice.level,
      cleanPublicName(friend.name, friend.address) ?? formatAddress(friend.address, 6),
      // A block confirmed while the notice waits for its worker still stops it.
      () => isCurrent() && !revocations.has(friend.address),
    ),
  });
  const runner = new NearbyRunner({
    service,
    currentFix,
    // None behind someone's back: a fix only while they look at the page.
    canTakeFix: () => isCurrent() && !document.hidden,
    onSnapshot(...report) {
      if (isCurrent()) onSnapshot(...report);
    },
    onError(error) {
      // eslint-disable-next-line no-console
      console.warn('[nearby]', error);
    },
  });

  let visibleTickAt = -Infinity;
  const visibleTick = (reason: 'foreground' | 'timer') => {
    visibleTickAt = Date.now();
    return runner.tick(reason);
  };
  let wasHidden = document.hidden;
  if (!wasHidden) void visibleTick('foreground');
  const onVisibility = () => {
    if (document.hidden) {
      wasHidden = true;
      // A socket can die unnoticed in a hidden tab; the next tick redials.
      void service.disconnect();
    } else if (wasHidden) {
      wasHidden = false;
      // Someone may be elsewhere by now: no "near you" from an area older than a visible page's.
      if (Date.now() - visibleTickAt > ACTIVE_TICK_MS) runner.clearFix();
      const due = Date.now() - visibleTickAt >= RETURN_AFTER_MS;
      if (due || runner.cutOff) void visibleTick('foreground');
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  // What waited for the network, e.g. switching off, goes out once it is back.
  const onOnline = () => {
    if (document.hidden) return;
    const joined = runner.busy;
    void visibleTick('timer').then(() => {
      // The tick it joined may have failed for want of the network that is back now.
      if (joined && !runner.healthy && !document.hidden) void visibleTick('timer');
    });
  };
  window.addEventListener('online', onOnline);
  const timer = setInterval(() => {
    if (!document.hidden) void visibleTick('timer');
  }, ACTIVE_TICK_MS);

  return {
    service,
    runner,
    stop() {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      clearInterval(timer);
      // Both for good: a tick still running must not publish or notify for this account.
      runner.stop();
      service.close();
    },
  };
}
