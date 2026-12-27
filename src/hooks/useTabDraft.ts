import { useLayoutEffect, useState } from 'react';
import type { SetStateAction } from 'react';

function read<T>(key: string, valid: (value: T) => boolean): T | undefined {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (data && typeof data === 'object' && valid(data)) return data;
  } catch { /* Storage can be blocked or corrupt. Keep editing in memory. */ }
  return undefined;
}

/** Only editable fields belong here. Never persist approval, signatures or the review step. */
export function useTabDraft<T>(
  scope: string | undefined,
  account: string | undefined | null,
  initial: T,
  valid: (value: T) => boolean,
) {
  const key = `sh:draft:v1:${scope}:${account || 'guest'}`;
  const guestKey = `sh:draft:v1:${scope}:guest`;
  const blank = JSON.stringify(initial);
  const load = (buffer?: T) => {
    const own = scope ? read(key, valid) : undefined;
    const pendingKey = `${key}:pending`;
    const pending = scope && account ? read(pendingKey, valid) : undefined;
    const guest = scope && account ? buffer ?? read(guestKey, valid) : undefined;
    // If a wallet already has a draft, finish the incoming one in a separate slot.
    // The earlier draft is available again once the incoming one is sent or cleared.
    return {
      key,
      scope,
      account,
      storageKey: (pending || (guest && own)) ? pendingKey : key,
      value: guest ?? pending ?? own ?? initial,
      transfer: !!guest,
    };
  };
  const [state, setState] = useState(() => load());
  const [saved, setSaved] = useState(false);
  const { storageKey, transfer } = state;
  const serialized = JSON.stringify(state.value);
  const empty = serialized === blank;
  if (state.key !== key) {
    // In-place connection keeps unsaved typing even if the browser blocked storage.
    const connecting = scope && state.scope === scope && !state.account && account;
    setState(load(connecting && !empty ? state.value : undefined));
  }

  useLayoutEffect(() => {
    if (!scope) return;
    try {
      if (empty) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, serialized);
      if (transfer) sessionStorage.removeItem(guestKey);
      setSaved(!empty);
    } catch {
      setSaved(false);
    }
  }, [storageKey, scope, guestKey, empty, serialized, transfer]);

  const update = (next: SetStateAction<T>) => setState((current) => ({
    ...current,
    value: typeof next === 'function' ? (next as (prev: T) => T)(current.value) : next,
  }));
  const discard = () => {
    if (!scope) return;
    try {
      if (sessionStorage.getItem(storageKey) === serialized) sessionStorage.removeItem(storageKey);
    } catch { /* Storage unavailable. */ }
  };
  return {
    value: state.value, update, saved, discard,
  };
}
