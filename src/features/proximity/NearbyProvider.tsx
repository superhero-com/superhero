import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { useRoomSession } from '@/features/chat/hooks/useRoomSession';
import { chatStoreOwner, subscribeChatStore } from '@/features/chat/storage/chat-store';
import { useAccount } from '@/hooks';

import { isNearbyConfigured } from './config';
import type { NearbySnapshot, SettingsChange } from './service';
import type { startNearby } from './start';
import { NEARBY_STORE_PREFIX, nearbyChatStore } from './store';

export interface NearbyContextValue {
  /** Configured, with an account whose chat is unlocked. */
  available: boolean;
  /** Running for this account, so `refresh` and `updateSettings` reach it. */
  ready: boolean;
  /** Null until the first tick for this account finishes. */
  snapshot: NearbySnapshot | null;
  relayDown: boolean;
  /** Its code failed to load, e.g. a deploy replaced it: a reload fixes that. */
  failed: boolean;
  /** Runs friends nearby for the account from now on, e.g. once its page opens. */
  open(): void;
  refresh(): Promise<void>;
  /**
   * Applied here at once, to the settings as stored then; friends and our
   * other devices get it once the relay takes it. Resolves once it is stored
   * and in `snapshot`; the round it starts runs on in the background.
   */
  updateSettings(change: SettingsChange): Promise<void>;
}

const NearbyContext = createContext<NearbyContextValue | null>(null);

type Running = ReturnType<typeof startNearby>;

/**
 * Runs friends nearby for the active account while chat is unlocked. Only an
 * account that used it on this device runs it unasked, like a phone that
 * holds settings; any other from the moment its page opens.
 */
export const NearbyProvider = ({ children }: { children: ReactNode }) => {
  const { activeAccount } = useAccount();
  const session = useRoomSession();
  // Friends nearby keeps its state in chat's store: it waits until chat bound it for this key.
  const storeOwner = useSyncExternalStore(subscribeChatStore, chatStoreOwner);
  const address = activeAccount ?? null;
  const pubkey = session.isUnlocked && session.pubkey === storeOwner ? storeOwner : null;
  const available = isNearbyConfigured() && !!address && !!pubkey;
  const scope = useMemo(() => ({ address, pubkey, available }), [address, pubkey, available]);

  const [used, setUsed] = useState<typeof scope | null>(null);
  const [failed, setFailed] = useState<typeof scope | null>(null);
  const [ready, setReady] = useState<typeof scope | null>(null);
  const [view, setView] = useState<{
    scope: typeof scope;
    snapshot: NearbySnapshot;
    relayDown: boolean;
  } | null>(null);
  const sessionRef = useRef<(Running & { scope: typeof scope }) | null>(null);

  useEffect(() => {
    if (!scope.available || !scope.pubkey) return undefined;
    const { pubkey: key } = scope;
    let cancelled = false;
    const check = () => {
      nearbyChatStore(key).getItem(`${NEARBY_STORE_PREFIX}${key}`).then(
        (row) => {
          if (!cancelled && row !== null) setUsed(scope);
        },
        () => undefined,
      );
    };
    check();
    // Another tab may have used it since, e.g. its page opened there.
    const onVisibility = () => {
      if (!document.hidden) check();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [scope]);

  const running = scope.available && used === scope;
  useEffect(() => {
    if (!running || !scope.address || !scope.pubkey) return undefined;
    const { address: account, pubkey: key } = scope;
    let stopped = false;
    import('./start').then(({ startNearby: start }) => {
      if (stopped) return;
      sessionRef.current = {
        scope,
        ...start({
          address: account,
          pubkey: key,
          isCurrent: () => !stopped,
          onSnapshot: (snapshot, healthy) => {
            if (!stopped) setView({ scope, snapshot, relayDown: !healthy });
          },
        }),
      };
      setReady(scope);
    }).catch(() => {
      if (!stopped) setFailed(scope);
    });
    return () => {
      stopped = true;
      if (sessionRef.current?.scope === scope) {
        sessionRef.current.stop();
        sessionRef.current = null;
      }
      setView((current) => (current?.scope === scope ? null : current));
      setReady((current) => (current === scope ? null : current));
    };
  }, [running, scope]);

  const open = useCallback(() => {
    if (scope.available) setUsed(scope);
  }, [scope]);

  const refresh = useCallback(async () => {
    const { current } = sessionRef;
    if (current?.scope === scope) await current.runner.tick('manual');
  }, [scope]);

  const updateSettings = useCallback(async (change: SettingsChange) => {
    const { current } = sessionRef;
    if (current?.scope !== scope) throw new Error('Friends nearby is not running');
    const { service, runner } = current;
    await service.updateSettings(change);
    // Shown now: the round below syncs, takes a fix and sends cards, which can take many
    // seconds. The change is stored, so a failed read only leaves the showing to that round.
    const next = await service.snapshot().catch(() => null);
    if (sessionRef.current !== current) return;
    if (next) {
      setView((shown) => ({
        scope, snapshot: next, relayDown: shown?.scope === scope && shown.relayDown,
      }));
    }
    // Turning it on needs a fix and a first round.
    void runner.tick('manual');
  }, [scope]);

  const shown = view?.scope === scope ? view : null;
  const value = useMemo<NearbyContextValue>(() => ({
    available: scope.available,
    ready: ready === scope,
    snapshot: shown?.snapshot ?? null,
    relayDown: shown?.relayDown ?? false,
    failed: failed === scope,
    open,
    refresh,
    updateSettings,
  }), [scope, ready, shown, failed, open, refresh, updateSettings]);
  return <NearbyContext.Provider value={value}>{children}</NearbyContext.Provider>;
};

export function useNearbyContext(): NearbyContextValue {
  const context = useContext(NearbyContext);
  if (!context) throw new Error('useNearbyContext must be used within NearbyProvider');
  return context;
}
