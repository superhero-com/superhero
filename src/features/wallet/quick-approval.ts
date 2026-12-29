import { useSyncExternalStore } from 'react';
import { indexForAddress } from './manifest-store';
import {
  decimalAe, parseQuickLimit, QUICK_MS, type QuickAction, type QuickRequest, type QuickResponse,
} from './quick-budget';
import type { VaultRecord } from './vault-record';
import type { UnlockResult } from './unlock-broker';

export { parseQuickLimit };

const preferenceKey = (address: string) => `wallet.quickApprovals.${address}`;
const localOnly = new Map<string, string>();

// Only the preference is persistent. Even a forged setting cannot start a
// session. An explicit choice on a verified, decoded signature is required.
function preference(address: string) {
  const key = preferenceKey(address);
  try {
    const raw = localOnly.get(key) ?? localStorage.getItem(key) ?? 'null';
    const value = JSON.parse(raw);
    const parsed = typeof value?.limit === 'string' ? parseQuickLimit(value.limit) : null;
    if (parsed) return { enabled: value.enabled === true, limit: decimalAe(parsed) };
  } catch { /* Blocked storage or corrupt data: ask every time. */ }
  return { enabled: false, limit: '1' };
}

interface ActiveWallet {
  address: string;
  networkId: string;
  isCurrent: () => boolean;
  onUnavailable: () => void;
}

interface Session {
  worker: Worker;
  abort: AbortController;
  timer: ReturnType<typeof setTimeout>;
  vault: string;
  remaining: bigint | null;
  inFlight: number;
  expiresAt: number;
}

let wallet: ActiveWallet | undefined;
let session: Session | undefined;
let generation = 0;
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (listen: () => void) => {
  listeners.add(listen);
  return () => { listeners.delete(listen); };
};
const snapshot = () => version;

function publish() {
  version += 1;
  listeners.forEach((notify) => notify());
}

export function stopQuickApprovals() {
  generation += 1;
  if (session) {
    clearTimeout(session.timer);
    session.abort.abort();
    session.worker.terminate();
    session = undefined;
  }
  publish();
}

// Bound by AeSdkProvider. Stop even on A -> B -> A, page cache restoration,
// a preference change in another tab, and requests still waiting for consent.
export function bindQuickWallet(active: ActiveWallet) {
  stopQuickApprovals();
  wallet = active;
  const onStorage = ({ key }: StorageEvent) => {
    if (!key || key === preferenceKey(active.address)
      || key === 'wallet.inlineManifest' || key === 'account:activeAccount') {
      stopQuickApprovals();
    }
  };
  window.addEventListener('pagehide', stopQuickApprovals);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('pagehide', stopQuickApprovals);
    window.removeEventListener('storage', onStorage);
    if (wallet === active) {
      wallet = undefined;
      stopQuickApprovals();
    }
  };
}

export function useQuickStatus(address: string) {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const current = wallet?.address === address ? session : undefined;
  return {
    remaining: current?.remaining != null ? decimalAe(current.remaining) : null,
    expiresAt: current?.remaining != null ? current.expiresAt : null,
    stop: stopQuickApprovals,
  };
}

export function useQuickApproval(address: string) {
  const status = useQuickStatus(address);
  const save = (enabled: boolean, limit: string) => {
    const parsed = parseQuickLimit(limit);
    if (parsed === null || !address) return;
    const key = preferenceKey(address);
    const value = JSON.stringify({ enabled, limit: decimalAe(parsed) });
    try {
      localStorage.setItem(key, value);
      localOnly.delete(key);
    } catch {
      localOnly.set(key, value);
    }
    stopQuickApprovals();
  };
  return {
    ...preference(address),
    ...status,
    save,
  };
}

async function ask(current: Session, request: QuickRequest): Promise<QuickResponse> {
  const { port1, port2 } = new MessageChannel();
  const { signal } = current.abort;
  let settle: (response: QuickResponse) => void;
  const result = new Promise<QuickResponse>((resolve) => { settle = resolve; });
  const closed = () => settle({ kind: 'closed' });
  const timer = setTimeout(closed, 15_000);
  signal.addEventListener('abort', closed);
  port1.onmessage = ({ data }) => settle(data);
  port1.onmessageerror = closed;
  try {
    current.worker.postMessage(request, [port2]);
    return await result;
  } catch {
    return { kind: 'closed' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', closed);
    port1.close();
  }
}

interface Check {
  address: string;
  networkId: string;
  index: number;
  record: VaultRecord;
  signal?: AbortSignal;
}

// This is the only entry point from the inline account. All other accounts,
// messages, untagged SDK requests, other networks and inner txs stay manual.
export async function prepareQuickApproval(check: Check, action: QuickAction) {
  const {
    address, networkId, index, record, signal,
  } = check;
  const settings = preference(address);
  const limit = parseQuickLimit(settings.limit);
  if (!settings.enabled || limit === null || typeof Worker === 'undefined') return null;
  const epoch = generation;
  const valid = () => epoch === generation && wallet?.address === address
    && wallet.networkId === networkId && wallet.isCurrent() && indexForAddress(address) === index
    && !signal?.aborted && document.visibilityState === 'visible';
  if (!valid()) return null;
  const { quickCost } = await import('./quick-policy');
  const cost = quickCost(action.tx, action.intent, address, networkId);
  if (cost === null || cost <= 0n || cost >= limit || !valid()) return null;
  const vault = JSON.stringify(record);
  const current = session;
  if (current) {
    if (Date.now() >= current.expiresAt || current.vault !== vault) {
      stopQuickApprovals();
      return null;
    }
    if (current.remaining === null || cost > current.remaining) return null;
    current.inFlight += 1;
    const response = await ask(current, { kind: 'sign', action });
    current.inFlight -= 1;
    if (response.kind === 'review') {
      if (current.inFlight === 0 && current.remaining === 0n && session === current) {
        stopQuickApprovals();
      }
      return null;
    }
    if (response.kind !== 'signed' || !valid() || session !== current || Date.now() >= current.expiresAt) {
      if (session === current) stopQuickApprovals();
      throw new Error('Quick approvals ended. Please review the action again.');
    }
    // Replies may arrive out of order. Only move the visible allowance down.
    if (response.remaining < current.remaining) current.remaining = response.remaining;
    if (current.remaining === 0n && current.inFlight === 0) stopQuickApprovals();
    else publish();
    return { kind: 'signed' as const, signed: response.signed };
  }

  return {
    kind: 'offer' as const,
    limit: settings.limit,
    async start({ factorId, kek }: UnlockResult) {
      if (!valid() || session) return;
      const expiresAt = Date.now() + QUICK_MS;
      let worker: Worker;
      try {
        worker = new Worker(new URL('./quick-approval.worker.ts', import.meta.url), { type: 'module' });
      } catch {
        wallet?.onUnavailable();
        return;
      }
      const next: Session = {
        worker,
        expiresAt,
        timer: setTimeout(stopQuickApprovals, QUICK_MS),
        vault,
        remaining: null,
        inFlight: 0,
        abort: new AbortController(),
      };
      generation += 1;
      session = next;
      worker.onerror = () => { if (session === next) stopQuickApprovals(); };
      const response = await ask(next, {
        kind: 'open',
        grant: {
          address, networkId, index, limit, expiresAt, record, factorId, kek,
        },
        first: action,
      });
      if (session !== next) {
        if (response.kind === 'closed' && wallet?.address === address) wallet.onUnavailable();
        return;
      }
      if (response.kind !== 'ready' || signal?.aborted || Date.now() >= expiresAt) {
        stopQuickApprovals();
        wallet?.onUnavailable();
      } else {
        next.remaining = response.remaining;
        publish();
      }
    },
  };
}
