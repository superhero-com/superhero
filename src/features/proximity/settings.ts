import { editableSettings } from './engine';
import {
  CLOCK_SKEW_SEC,
  FETCH_LOOKBACK_SEC,
  type Level,
  rank,
  type SettingsPayload,
  settingsRumor,
  WRAP_LIFETIME_SEC,
} from './protocol';

export type SettingsUpdate = Omit<SettingsPayload, 'v' | 'seq'>;

export type Operation =
  | { type: 'sharing'; enabled: boolean }
  | { type: 'default'; level: Level }
  | { type: 'friend'; address: string; level: Level | null };

export interface Edit {
  operation: Operation;
  after: number;
  at: number;
  observed?: Level | boolean;
}

export type SettingsChange = Edit | SettingsUpdate | ((current: SettingsUpdate) => SettingsUpdate);

export interface Intent {
  id: string;
  at: number;
  after: number;
  operations: (Operation & { observed?: Level | boolean })[];
}

export class SettingsTooLarge extends Error {
  constructor() {
    super('Too many custom sharing levels. Reset some friends to the default and try again.');
  }
}

export function checkSize(settings: SettingsUpdate, pubkey: string, seq: number) {
  // The next NIP-44 padding step would make the base64 seal exceed 65,535 bytes.
  const rumor = settingsRumor(
    {
      ...settings, enabled: false, v: 1, seq,
    },
    pubkey,
    Math.floor(seq / 1000),
  );
  if (new TextEncoder().encode(JSON.stringify(rumor)).length > 40960) throw new SettingsTooLarge();
}

export function wireSettings(settings: SettingsPayload, pubkey: string): SettingsPayload {
  try {
    checkSize(settings, pubkey, settings.seq);
    return settings;
  } catch (error) {
    if (settings.enabled || !(error instanceof SettingsTooLarge)) throw error;
    // Keep a legacy oversized list locally while transmitting the revocation.
    return { ...settings, default_level: 'off', levels: {} };
  }
}

export function missedWindow(last: number, now: number) {
  return now - last >= WRAP_LIFETIME_SEC - FETCH_LOOKBACK_SEC || last - now > CLOCK_SKEW_SEC;
}

export function applyEdit(current: SettingsUpdate, operation: Operation): SettingsUpdate {
  switch (operation.type) {
    case 'sharing':
      return { ...current, enabled: operation.enabled };
    case 'default':
      return { ...current, default_level: operation.level };
    case 'friend': {
      const levels = { ...current.levels };
      if (operation.level === null) delete levels[operation.address];
      else levels[operation.address] = operation.level;
      return { ...current, levels };
    }
  }
}

export function changes(before: SettingsUpdate, update: SettingsUpdate): Operation[] {
  const ops: Operation[] = [];
  if (before.enabled !== update.enabled) ops.push({ type: 'sharing', enabled: update.enabled });
  if (before.default_level !== update.default_level) ops.push({ type: 'default', level: update.default_level });
  const addresses = new Set([...Object.keys(before.levels), ...Object.keys(update.levels)]);
  for (const address of addresses) {
    if (before.levels[address] !== update.levels[address]) ops.push({ type: 'friend', address, level: update.levels[address] ?? null });
  }
  return ops;
}

export function observedValue(current: SettingsUpdate, op: Operation) {
  if (op.type === 'sharing') return current.enabled;
  if (op.type === 'friend') return current.levels[op.address] ?? current.default_level;
  return current.default_level;
}

function increases(current: SettingsUpdate, op: Operation) {
  switch (op.type) {
    case 'sharing':
      return op.enabled && !current.enabled;
    case 'default':
      return rank(op.level) > rank(current.default_level);
    case 'friend':
      return (
        rank(op.level ?? current.default_level)
        > rank(current.levels[op.address] ?? current.default_level)
      );
  }
}

export function reconcile(
  settings: SettingsPayload | null,
  madeHere: number | null,
  intents: readonly Intent[],
  suspended: boolean,
  now: number,
): SettingsUpdate | null {
  let update = editableSettings(settings);
  const stored = update;
  let applied = false;
  let confirmed = !suspended;
  for (const { after, at, operations } of intents) {
    const unseen = settings && settings.seq !== madeHere && settings.seq > after;
    if (unseen && settings.seq > at) continue;
    const stale = missedWindow(Math.floor(at / 1000), now);
    for (const op of operations) {
      // Never turn an edit of stale data into a grant, even if its clock ran ahead.
      if (stale && (op.type !== 'sharing' || op.enabled)) continue;
      const tied = settings?.seq === after
        && op.observed !== undefined
        && op.observed !== observedValue(stored, op);
      if ((unseen || tied) && increases(update, op)) continue;
      if (op.type === 'sharing') confirmed = true;
      update = applyEdit(update, op);
      applied = true;
    }
  }
  return applied && confirmed ? update : null;
}
