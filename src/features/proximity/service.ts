import type { NostrEvent } from 'nostr-tools/pure';

import {
  editableSettings,
  type Incoming,
  type NearbyState,
  type Notice,
  type Step,
  evaluate,
  INITIAL_STATE,
  ingest,
  mayHoldOurCards,
  planGone,
  planNewFriends,
  planNotified,
  planRound,
  planSettings,
  planSettingsRefresh,
} from './engine';
import { isTrusted, type VerifiedFriend } from './friends';
import {
  type Area,
  cutArea,
  type Level,
  FETCH_LOOKBACK_SEC,
  levelFor,
  openMessage,
  type Outgoing,
  PROTOCOL_VERSION,
  rank,
  type SettingsPayload,
  sealMessage,
  WRAP_TIME_JITTER_SEC,
  wrapMessage,
  wrapSealed,
} from './protocol';
import { Outbox, type Queued } from './outbox';
import {
  chained, runningChanges, type RunningChanges, TAB_ID,
} from './locks';
import { type Inbox, type Keys, WrapRefused } from './relay';
import type { FriendRevocations } from './revocations';
import {
  type Intent,
  type SettingsChange,
  type SettingsUpdate,
  type Operation,
  applyEdit,
  changes,
  checkSize,
  missedWindow,
  observedValue,
  reconcile,
  SettingsTooLarge,
  wireSettings,
} from './settings';
import { NEARBY_STORE_PREFIX } from './store';

export type { SettingsChange, SettingsUpdate } from './settings';

/** What the service needs of a store: the chat session's encrypted one on the web. */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface NearbyDeps {
  keys: Keys;
  inbox: Inbox;
  store: KeyValueStore;
  /** Mutual follows confirmed on-chain; `previous` lets it reuse recent confirmations. */
  loadFriends(
    previous: Readonly<Record<string, VerifiedFriend>>,
    nowMs: number
  ): Promise<VerifiedFriend[]>;
  notify(notice: Notice, friend: VerifiedFriend): Promise<void> | void;
  now?: () => number;
  permission?: () => Promise<Level | 'denied' | 'unavailable'>;
  isCurrent?: () => boolean;
  revocations?: FriendRevocations;
  /**
   * Called between wraps made or opened, so a long batch lets the page handle
   * input meanwhile. Defaults to a macrotask once a few ms of work have passed.
   */
  pause?: () => Promise<void>;
}

interface Persisted {
  state: NearbyState;
  friends: Record<string, VerifiedFriend>;
  friendsAt: number | null;
  /** Seconds: when the last successful fetch started. */
  syncedAt: number | null;
  /** Seq of the newest settings this device made, to tell them from another device's. */
  settingsMadeHere: number | null;
  checkedAt: number | null;
  suspended: boolean;
  missedRound: number | null;
  recovery?: { recipient: string; seq: number; expiration: number; validUntil?: number }[];
  outbox: Queued[];
}

type QueuedKind = 'settings' | 'withdrawal' | 'area';

/** A step's outcome: `interrupted` when a settings change stopped it before its next area card. */
interface Applied {
  data: Persisted;
  interrupted: boolean;
}

/**
 * Which fetched wraps were already opened, in a row of its own: anyone can fill
 * our inbox, and a row too big to read back must not keep the settings and the
 * outbox from loading, or sharing from switching off. Losing it only means
 * opening some wraps again, which changes nothing.
 */
interface InboxRecords {
  /** Wrap id → created_at, for wraps inside the next fetch window that were already opened. */
  seen: Record<string, number>;
  /**
   * Wrap id → sender, for seen cards from keys that weren't friends. Reopened
   * only once the sender is verified: anyone can fill our inbox.
   */
  strangers: Record<string, string>;
}

export type NearbySnapshot = Pick<Persisted, 'state' | 'friends' | 'syncedAt'> & {
  /** Wraps still waiting in the outbox, plus settings changes not applied yet. */
  pending: number;
  suspended?: boolean;
  oversized?: boolean;
  outboxError?: 'corrupt' | 'unavailable';
};
export interface SyncOptions {
  /**
   * Someone asked, e.g. the screen opened or a setting changed: the friend
   * list is reloaded once it is ten seconds old, even while sharing is off.
   */
  manual?: boolean;
}

const FRIENDS_REFRESH_MS = 30 * 60 * 1000;
/** For a refresh someone asked for, e.g. right after following a friend back. */
const FRIENDS_REFRESH_MANUAL_MS = 10 * 1000;
/**
 * A fetch has no read timeout, and calls run one at a time: a hung friend
 * lookup would otherwise hold back every later call, switching off too.
 */
export const FRIENDS_LOAD_TIMEOUT_MS = 60 * 1000;
/**
 * A lookup still running when its caller gave up is joined, not started again,
 * for this long: a long list then finishes instead of a new lookup piling onto
 * the old one each sync. Past it, one that hung is left behind.
 */
export const FRIENDS_LOOKUP_MAX_AGE_MS = 5 * 60 * 1000;
/** Cards from strangers kept for reopening once they turn out to be friends; the newest stay. */
const MAX_STRANGERS = 1000;

const EMPTY: Persisted = {
  state: INITIAL_STATE,
  friends: {},
  friendsAt: null,
  syncedAt: null,
  settingsMadeHere: null,
  checkedAt: null,
  suspended: false,
  missedRound: null,
  outbox: [],
};
const NO_RECORDS: InboxRecords = { seen: {}, strangers: {} };

const sec = (ms: number) => Math.floor(ms / 1000);

/** Thrown by a service after {@link NearbyService.close}. */
export class NearbyClosed extends Error {
  constructor() {
    super('friends nearby service closed');
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const expired = (wrap: NostrEvent, nowSec: number) => {
  const expiration = wrap.tags.find((tag) => tag[0] === 'expiration')?.[1];
  return expiration !== undefined && Number(expiration) <= nowSec;
};

const recipientOf = (wrap: NostrEvent) => wrap.tags.find((tag) => tag[0] === 'p')?.[1];

/**
 * Waits for a macrotask once `budgetMs` of work have passed since the last one,
 * but only while the page is visible: a hidden tab has nothing to keep
 * responsive, and throttles timers to a second or more while we hold the lock.
 */
function timeSliced(budgetMs = 8): () => Promise<void> {
  let since = Date.now();
  return async () => {
    if (Date.now() - since < budgetMs) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    since = Date.now();
  };
}

/**
 * The same seal in a new wrap, dated now, once the wrap is older than its
 * backdating: a receiver that fetched since would never see it. It keeps its
 * expiration, so the message still drops out in time.
 */
function current(entry: Queued, nowSec: number): Queued {
  if (nowSec - entry.wrap.created_at <= WRAP_TIME_JITTER_SEC) return entry;
  const expiration = Number(entry.wrap.tags.find((tag) => tag[0] === 'expiration')?.[1]);
  return { ...entry, wrap: wrapSealed(entry, nowSec, {}, expiration) };
}

const byPubkey = (friends: readonly VerifiedFriend[]) => (
  new Map(friends.map((friend) => [friend.pubkey, friend.address]))
);

/** The `limit` strangers whose cards were fetched last. */
function newestStrangers(
  strangers: Record<string, string>,
  seen: Record<string, number>,
  limit: number,
): Record<string, string> {
  const ids = Object.keys(strangers);
  if (ids.length <= limit) return strangers;
  const kept = ids.sort((a, b) => seen[b] - seen[a]).slice(0, limit);
  return Object.fromEntries(kept.map((id) => [id, strangers[id]]));
}

/**
 * Local times never lie in the future: one sync under a clock that ran ahead
 * would otherwise keep the friend list from refreshing, a friend trusted, or
 * our area fresh, for as long as it ran ahead. Seqs stay as they are: a lower
 * one would sort our next messages below ones receivers already hold.
 */
function clampTimes(data: Persisted, nowMs: number): Persisted {
  const nowSec = sec(nowMs);
  const before = (time: number | null, now: number) => (time === null ? null : Math.min(time, now));
  const { own, episodes, settingsSentAt } = data.state;
  return {
    ...data,
    friendsAt: before(data.friendsAt, nowMs),
    syncedAt: before(data.syncedAt, nowSec),
    friends: Object.fromEntries(
      Object.entries(data.friends).map(([address, friend]) => [
        address,
        friend.verifiedAt > nowMs ? { ...friend, verifiedAt: nowMs } : friend,
      ]),
    ),
    state: {
      ...data.state,
      own: own && {
        ...own,
        at: Math.min(own.at, nowSec),
        // As the spec says for a self copy without it: a full refresh at its own time.
        refreshedAt: Math.min(own.refreshedAt ?? own.at, nowSec),
      },
      settingsSentAt: before(settingsSentAt ?? null, nowSec),
      episodes: Object.fromEntries(
        Object.entries(episodes).map(([address, episode]) => [
          address,
          {
            ...episode,
            startedAt: before(episode.startedAt, nowSec),
            lastMatchAt: before(episode.lastMatchAt, nowSec),
          },
        ]),
      ),
    },
  };
}

/** Our last round went out while this device had no friend list: the next list gets it too. */
const missedRound = (data: Persisted) => (
  data.missedRound !== null && data.missedRound === data.state.own?.seq
);

class Interrupted extends Error {
  constructor(readonly discard = false) {
    super('Nearby delivery interrupted');
  }
}

function sameSettings(a: SettingsPayload, b: SettingsPayload) {
  return (
    a.seq === b.seq
    && a.enabled === b.enabled
    && a.default_level === b.default_level
    && Object.keys(a.levels).length === Object.keys(b.levels).length
    && Object.entries(a.levels).every(([address, level]) => b.levels[address] === level)
  );
}

function continuityLost(data: Persisted, now: number) {
  const last = data.checkedAt ?? data.syncedAt;
  return !!data.state.settings?.enabled && (last === null || missedWindow(last, now));
}

let changeCount = 0;

export interface SyncResult {
  notices: Notice[];
  fetched: number;
  rejected: Record<string, number>;
}

/**
 * Runs friends nearby for one Nostr key: fetches and applies the inbox, sends
 * rounds and settings, shows notices. Calls are queued, so a fix arriving
 * during a sync waits for it instead of racing it over the same state. The
 * queue is shared with any other service for the same key and store, and
 * with other tabs.
 */
export class NearbyService {
  private readonly storeKey: string;

  private readonly recordsKey: string;

  private readonly outbox: Outbox;

  private readonly unsubscribe?: () => void;

  private readonly intentKey: string;

  private readonly now: () => number;

  private readonly pause: () => Promise<void>;

  private readonly running: RunningChanges;

  /** This service's changes still in `running`. */
  private readonly changes = new Set<string>();

  private closed = false;

  private readBlocked = false;

  private lookup: {
    version?: number;
    startedMs: number;
    done: boolean;
    list: Promise<VerifiedFriend[]>;
  } | null = null;

  constructor(private readonly deps: NearbyDeps) {
    this.storeKey = `${NEARBY_STORE_PREFIX}${deps.keys.pubkey}`;
    this.recordsKey = `${this.storeKey}:inbox`;
    this.outbox = new Outbox(deps.store, `${this.storeKey}:outbox`, deps.keys.pubkey, () => this.assertOpen());
    this.unsubscribe = deps.revocations?.subscribe(() => {
      this.lookup = null;
      void this.run(async () => {
        const data = await this.removeRevoked(await this.load());
        const sent = await this.sendOutbox(data, (kind) => kind === 'withdrawal');
        if (sent.data !== data) await this.save(sent.data);
      }).catch(() => undefined);
    });
    this.intentKey = `${this.storeKey}:intent`;
    this.running = runningChanges(deps.store, this.storeKey);
    this.now = deps.now ?? Date.now;
    this.pause = deps.pause ?? timeSliced();
  }

  private get isClosed(): boolean {
    return this.closed || this.deps.isCurrent?.() === false;
  }

  private assertOpen(): void {
    if (this.isClosed) throw new NearbyClosed();
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    return chained(this.deps.store, this.storeKey, () => {
      this.assertOpen();
      return task();
    });
  }

  /**
   * Throws when the row can't be read: starting over instead, the next save
   * would write over it, and an Off that hasn't reached the relay yet could
   * turn back on. A row that reads but doesn't parse starts over.
   */
  private async loadState(): Promise<Persisted> {
    const raw = await this.deps.store.getItem(this.storeKey);
    let stored: Partial<Persisted> = {};
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Persisted;
        if (parsed.state?.v === 1) stored = parsed;
      } catch {
        // Unreadable JSON: start over.
      }
    }
    const data = { ...EMPTY, ...stored };
    if (continuityLost(data, sec(this.now()))) data.suspended = true;
    return clampTimes(data, this.now());
  }

  private async load(): Promise<Persisted> {
    await this.deps.revocations?.load();
    const data = await this.loadState();
    const outbox = await this.outbox.load();
    if (!data.recovery) return { ...data, outbox };
    const byRecipient = new Map(outbox.map((entry) => [entry.recipient, entry]));
    const now = sec(this.now());
    for (const {
      recipient, seq, expiration, validUntil,
    } of data.recovery) {
      if (expiration <= now || (validUntil && validUntil <= now)) continue;
      let message: Outgoing;
      if (validUntil) {
        message = {
          type: 'card',
          recipient,
          card: {
            v: PROTOCOL_VERSION, level: 'off', seq, valid_until: validUntil,
          },
        };
      } else {
        if (!data.state.settings || data.state.settings.seq !== seq) continue;
        message = {
          type: 'settings',
          settings: wireSettings(data.state.settings, this.deps.keys.pubkey),
        };
      }
      const sealed = await sealMessage(
        message,
        this.deps.keys.identity,
        now,
        undefined,
        this.deps.keys.pubkey,
      );
      const wrap = wrapSealed(sealed, now, {}, expiration);
      byRecipient.set(recipient, {
        ...sealed,
        wrap,
        card: message.type === 'card' ? message.card : undefined,
      });
      await this.pause();
      this.assertOpen();
    }
    return { ...data, outbox: [...byRecipient.values()] };
  }

  private async save({ outbox, ...data }: Persisted): Promise<void> {
    this.assertOpen();
    const stored: Omit<Persisted, 'outbox'> = { ...data, recovery: undefined };
    try {
      await this.outbox.save(outbox);
    } catch (error) {
      this.assertOpen();
      // An Off must survive even when the encrypted recipient batch no longer fits.
      if (
        stored.state.settings?.enabled !== false
        || outbox.some((e) => e.card && (e.card.level !== 'off' || !e.card.seq))
      ) throw error;
      stored.recovery = outbox.map(({ recipient, wrap, card }) => ({
        recipient,
        seq: card?.seq ?? stored.state.settings!.seq,
        validUntil: card?.valid_until,
        expiration: Number(wrap.tags.find((t) => t[0] === 'expiration')?.[1]),
      }));
    }
    this.assertOpen();
    await this.deps.store.setItem(this.storeKey, JSON.stringify(stored));
  }

  private trusted(data: Persisted, nowMs: number) {
    return byPubkey(Object.values(data.friends).filter((friend) => this.allowed(friend, nowMs)));
  }

  private allowed(friend: VerifiedFriend, nowMs: number) {
    return !this.deps.revocations?.has(friend.address) && isTrusted(friend, nowMs);
  }

  private async removeRevoked(data: Persisted) {
    const revoked = this.deps.revocations;
    if (!revoked) return data;
    const gone = Object.values(data.friends).filter((f) => revoked.has(f.address));
    if (!gone.length) return data;
    const nowMs = this.now();
    const step = planGone(data.state, gone, nowMs, true);
    const entries = await this.queue(step.messages, nowMs);
    const keys = new Set(gone.map((f) => f.pubkey));
    const friends = { ...data.friends };
    for (const f of gone) delete friends[f.address];
    const outbox = [...data.outbox.filter((entry) => !keys.has(entry.recipient)), ...entries];
    const next = {
      ...data, state: step.state, friends, friendsAt: 0, outbox,
    };
    await this.save(next);
    return next;
  }

  private async loadRecords(): Promise<InboxRecords> {
    try {
      const raw = await this.deps.store.getItem(this.recordsKey);
      return raw ? { ...NO_RECORDS, ...(JSON.parse(raw) as InboxRecords) } : NO_RECORDS;
    } catch {
      // Unreadable: the wraps are opened again.
      return NO_RECORDS;
    }
  }

  /** Saved after the state, so a write that fails in between only reopens wraps. */
  private async saveRecords(records: InboxRecords): Promise<void> {
    this.assertOpen();
    try {
      await this.deps.store.setItem(this.recordsKey, JSON.stringify(records));
    } catch {
      // The next sync reopens what this one couldn't record.
    }
  }

  private async loadIntents(): Promise<Intent[]> {
    const raw = await this.deps.store.getItem(this.intentKey);
    if (!raw) return [];
    const intents: Intent[] = JSON.parse(raw);
    if (!Array.isArray(intents)) throw new Error('Invalid Nearby changes');
    return intents;
  }

  /** Changes are written and removed outside the call queue, one at a time. */
  private editIntents(edit: (intents: Intent[]) => Intent[]): Promise<void> {
    return chained(this.deps.store, this.intentKey, async () => {
      const intents = await this.loadIntents();
      const next = edit(intents);
      if (next.length === intents.length && next.every((intent, i) => intent === intents[i])) {
        return;
      }
      // Closed meanwhile, e.g. by an account switch: write nothing back.
      this.assertOpen();
      if (next.length) await this.deps.store.setItem(this.intentKey, JSON.stringify(next));
      else await this.deps.store.removeItem(this.intentKey);
    });
  }

  private intended(data: Persisted, intents: readonly Intent[]) {
    return reconcile(
      data.state.settings,
      data.settingsMadeHere,
      intents,
      data.suspended,
      sec(this.now()),
    );
  }

  /**
   * Reloads the friend list once it is older than `maxAgeMs`. Friends who left
   * get an 'off' card, and new ones our current area, or an 'off' card while
   * sharing is off. If the lookup fails, the old list stays, so the next call
   * tries again; if those cards fail, friends who left stay listed until their
   * 'off' card is out, but untrusted, so no area reaches them meanwhile. If a
   * settings change stops the new friends' cards, they aren't listed yet: the
   * next refresh finds them new again and sends them cards on the new settings.
   */
  private async friends(
    data: Persisted,
    nowMs: number,
    maxAgeMs = FRIENDS_REFRESH_MS,
    sendNewFriendCards = true,
  ): Promise<Persisted> {
    if (data.friendsAt !== null && nowMs - data.friendsAt < maxAgeMs) return data;
    const lookup = this.lookUpFriends(data, nowMs, maxAgeMs);
    let list: VerifiedFriend[];
    try {
      list = await withTimeout(lookup.list, FRIENDS_LOAD_TIMEOUT_MS, 'friend list');
    } catch {
      return data;
    }
    list = list.filter((f) => !this.deps.revocations?.has(f.address));
    const friends = Object.fromEntries(list.map((friend) => [friend.address, friend]));
    const gone = Object.values(data.friends).filter(
      (friend) => friends[friend.address]?.pubkey !== friend.pubkey,
    );
    try {
      let next = (await this.apply(data, planGone(data.state, gone, nowMs), nowMs)).data;
      if (sendNewFriendCards) {
        const added = list.filter((f) => data.friends[f.address]?.pubkey !== f.pubkey);
        // A first list holds nobody new to share with: our next round reaches them all,
        // and cards now would double it. 'Off' cards still go out: this device may have
        // switched off before it knew anyone. Only an area needs a recent confirmation.
        const sharing = next.state.settings?.enabled;
        const first = data.friendsAt === null && !missedRound(data);
        const cards = !sharing ? added : first ? [] : added.filter((f) => isTrusted(f, nowMs));
        const sent = await this.apply(
          { ...next, friends },
          planNewFriends(next.state, cards, nowMs),
          nowMs,
        );
        if (sent.interrupted) {
          // The old list and its time, minus those who left: their 'off' cards are out.
          // A rotated key's old entry stays out too, or it would count as trusted again.
          const left = new Set(gone.map((friend) => friend.address));
          return {
            ...sent.data,
            friends: Object.fromEntries(
              Object.entries(data.friends).filter(([address]) => !left.has(address)),
            ),
          };
        }
        next = sent.data;
      }
      return {
        ...next,
        friends,
        friendsAt: lookup.startedMs,
        missedRound: null,
      };
    } catch {
      const kept = { ...data.friends };
      gone.forEach((friend) => {
        kept[friend.address] = { ...friend, verifiedAt: 0 };
      });
      return { ...data, friends: kept };
    }
  }

  /**
   * The running lookup if it is younger than {@link FRIENDS_LOOKUP_MAX_AGE_MS},
   * or the last one's list if that is younger than `maxAgeMs`; else a new one.
   * One that fails is dropped, so the next call tries again.
   */
  private lookUpFriends(data: Persisted, nowMs: number, maxAgeMs: number) {
    const last = this.lookup;
    if (last && last.version === this.deps.revocations?.version) {
      const age = nowMs - last.startedMs;
      if (age >= 0 && age < (last.done ? maxAgeMs : FRIENDS_LOOKUP_MAX_AGE_MS)) return last;
    }
    const lookup = {
      startedMs: nowMs,
      version: this.deps.revocations?.version,
      done: false,
      list: this.deps.loadFriends(data.friends, nowMs),
    };
    this.lookup = lookup;
    lookup.list.then(
      () => {
        lookup.done = true;
      },
      () => {
        if (this.lookup === lookup) this.lookup = null;
      },
    );
    return lookup;
  }

  private async precision(): Promise<Level | 'unavailable'> {
    if (!this.deps.permission) return 'neighborhood';
    const level = await this.deps.permission().catch(() => 'unavailable' as const);
    return level === 'denied' ? 'off' : level;
  }

  private async limitCards(messages: readonly Outgoing[]) {
    if (!this.deps.permission || !messages.some((m) => m.type === 'card' && m.card.level !== 'off')) return messages;
    const limit = await this.precision();
    if (limit === 'unavailable' || limit === 'off') return messages;
    return messages.map((message) => {
      if (message.type !== 'card' || rank(message.card.level) <= rank(limit)) return message;
      const {
        v, seq, valid_until, refreshed_at,
      } = message.card;
      return {
        ...message,
        card: {
          ...cutArea(message.card, limit), v, seq, valid_until, refreshed_at,
        },
      };
    });
  }

  /** Seals and wraps each message for its recipient, keeping the seal for the outbox. */
  private async queue(messages: readonly Outgoing[], nowMs: number): Promise<Queued[]> {
    const { keys } = this.deps;
    const nowSec = sec(nowMs);
    const queued: Queued[] = [];
    for (const message of await this.limitCards(messages)) {
      const sealed = await sealMessage(message, keys.identity, nowSec, undefined, keys.pubkey);
      const wrap = wrapSealed(sealed, nowSec);
      if (message.type === 'card') {
        const { level, valid_until, seq } = message.card;
        queued.push({ ...sealed, wrap, card: { level, valid_until, seq } });
      } else {
        queued.push({ ...sealed, wrap });
      }
      await this.pause();
      this.assertOpen();
    }
    return queued;
  }

  /**
   * Wraps a step's messages and publishes each as soon as it is made: first the
   * friends' cards, then, once all of them are out, what goes to our own inbox
   * (self copy, settings, notified records). Then adopts the step's state. A
   * self copy out without its round would make our devices take the round as
   * sent, so friends it missed would wait for the next full refresh.
   *
   * Throws when the relay is unreachable or refuses one of our own copies, and
   * stops wrapping once one has failed; the caller then keeps its old state and
   * retries later. A refused friend's card is let go: flooding one friend's
   * inbox must not stop us from sharing with the others, or from switching off.
   * A settings change made meanwhile stops it before its next area card for a
   * friend; then nothing goes to our own inbox, and the old state stays, with
   * the step's seqs used up.
   */
  private async apply(data: Persisted, step: Step, nowMs: number): Promise<Applied> {
    const me = this.deps.keys.pubkey;
    const toFriend = (message: Outgoing) => message.type === 'card' && message.recipient !== me;
    const recipients = new Map(
      Object.values(data.friends).map((friend) => [friend.pubkey, friend]),
    );
    const messages = await this.limitCards(step.messages.filter(toFriend));
    const sent = await this.publish(messages, nowMs, recipients);
    const complete = sent
      && (await this.publish(
        step.messages.filter((message) => !toFriend(message)),
        nowMs,
        recipients,
      ));
    if (!complete) {
      const state = { ...data.state, highestSeq: step.state.highestSeq };
      return { data: { ...data, state }, interrupted: true };
    }
    return { data: { ...data, state: step.state }, interrupted: false };
  }

  private deliver(
    wrap: NostrEvent,
    card: Queued['card'],
    friend?: VerifiedFriend,
    intentId?: string,
    enabledCopy = false,
  ) {
    const area = card && card.level !== 'off';
    const check = () => {
      this.assertOpen();
      if (
        (area || enabledCopy)
        && this.running.size > (intentId && this.running.has(intentId) ? 1 : 0)
      ) throw new Interrupted();
      if (
        area
        && ((friend && !this.allowed(friend, this.now())) || card.valid_until <= sec(this.now()))
      ) throw new Interrupted(true);
    };
    const permission = async () => {
      const limit = await this.precision();
      if (limit === 'unavailable') throw new Interrupted();
      if (card && rank(card.level) > rank(limit)) throw new Interrupted(true);
      return check;
    };
    const { inbox } = this.deps;
    try {
      check();
    } catch (error) {
      return Promise.reject(error);
    }
    if (!area || !this.deps.permission) return inbox.publish(wrap, check);
    return permission().then((authorize) => {
      authorize();
      return inbox.publish(wrap, permission);
    });
  }

  private async publish(
    messages: readonly Outgoing[],
    nowMs: number,
    recipients: ReadonlyMap<string, VerifiedFriend>,
  ): Promise<boolean> {
    const { keys } = this.deps;
    const nowSec = sec(nowMs);
    let failure = null as { error: unknown } | null;
    let interrupted = false;
    const sent: Promise<void>[] = [];
    for (const message of messages) {
      this.assertOpen();
      if (failure) break;
      const card = message.type === 'card' ? message.card : undefined;
      if (card && card.level !== 'off' && (this.running.size || interrupted)) {
        interrupted = true;
        continue;
      }
      const wrap = await wrapMessage(message, keys.identity, nowSec, undefined, keys.pubkey);
      const recipient = recipientOf(wrap)!;
      const own = recipient === keys.pubkey;
      const friend = recipients.get(recipient);
      if (card && card.level !== 'off' && !own && (!friend || !this.allowed(friend, this.now()))) {
        interrupted = true;
        continue;
      }
      sent.push(
        this.deliver(
          wrap,
          card,
          friend,
          undefined,
          message.type === 'settings' && message.settings.enabled,
        ).catch((error: unknown) => {
          if (error instanceof Interrupted) interrupted = true;
          else if (!(error instanceof WrapRefused) || own) failure ??= { error };
        }),
      );
      await this.pause();
      this.assertOpen();
    }
    await Promise.all(sent);
    this.assertOpen();
    if (failure) throw failure.error;
    return !interrupted;
  }

  /** Opens wraps addressed to us; one that doesn't open comes back as such. */
  private async openAll(wraps: readonly NostrEvent[], nowSec: number): Promise<Incoming[]> {
    const { keys } = this.deps;
    const incoming: Incoming[] = [];
    for (const wrap of wraps) {
      incoming.push({
        id: wrap.id,
        opened: await openMessage(wrap, keys.identity, nowSec, keys.pubkey),
      });
      await this.pause();
      this.assertOpen();
    }
    return incoming;
  }

  private async fetchInbox(data: Persisted) {
    this.assertOpen();
    this.readBlocked = true;
    const since = data.syncedAt === null ? undefined : data.syncedAt - FETCH_LOOKBACK_SEC;
    const wraps = await this.deps.inbox.fetch(since);
    this.assertOpen();
    this.readBlocked = false;
    return wraps;
  }

  /**
   * Publishes the outbox and keeps only what couldn't reach the relay. A wrap
   * the relay refused for good or that expired is dropped: sending it again
   * can't help. One refused for a reason that may pass, e.g. an internal
   * error, stays. Each carries a seq, so one that goes out late never undoes a
   * newer change. The error is the first failure that shows the relay failing
   * us: not one friend's inbox refusing for now, which `apply` lets go too.
   */
  private async sendOutbox(
    data: Persisted,
    shouldSend: (kind: QueuedKind, entry: Queued) => boolean,
    intentId?: string,
  ): Promise<{ data: Persisted; error: unknown }> {
    if (!data.outbox.length) return { data, error: null };
    this.assertOpen();
    const nowMs = this.now();
    const nowSec = sec(nowMs);
    const { keys } = this.deps;
    const { settings } = data.state;
    const friends = byPubkey(Object.values(data.friends).filter((f) => this.allowed(f, nowMs)));
    const precision = data.outbox.some(
      (e) => e.card && e.card.level !== 'off' && shouldSend('area', e),
    )
      ? await this.precision()
      : 'unavailable';
    let error: unknown = null;
    const decide = async (entry: Queued): Promise<'drop' | 'keep' | 'send'> => {
      const { card, recipient } = entry;
      if (expired(entry.wrap, nowSec) || (card && card.valid_until <= nowSec)) return 'drop';
      const kind = card ? (card.level === 'off' ? 'withdrawal' : 'area') : 'settings';
      if (!shouldSend(kind, entry)) return 'keep';
      if (!card) {
        const opened = await openMessage(entry.wrap, keys.identity, nowSec, keys.pubkey);
        if (
          !opened.ok
          || opened.value.type !== 'settings'
          || !settings
          || data.suspended
          || !sameSettings(opened.value.settings, wireSettings(settings, keys.pubkey))
        ) return 'drop';
        if (this.running.size > (intentId ? 1 : 0)) return 'keep';
      }
      if (card && kind === 'area') {
        const address = friends.get(recipient);
        if (this.running.size > (intentId ? 1 : 0) || precision === 'unavailable') return 'keep';
        if (
          data.suspended
          || !settings
          || !address
          || rank(card.level) > rank(precision)
          || rank(card.level) > rank(levelFor(settings, address))
        ) return 'drop';
      }
      return 'send';
    };
    // Decided and wrapped again one at a time, so a long outbox doesn't hold the page;
    // each goes out as soon as it is ready.
    const remaining: Promise<Queued | null>[] = [];
    for (const entry of data.outbox) {
      const decision = await decide(entry);
      if (decision !== 'send') {
        remaining.push(Promise.resolve(decision === 'keep' ? entry : null));
        continue;
      }
      const queued = current(entry, nowSec);
      const address = friends.get(queued.recipient);
      remaining.push(
        this.deliver(
          queued.wrap,
          queued.card,
          address ? data.friends[address] : undefined,
          intentId,
          !queued.card && !!settings?.enabled,
        ).then(
          () => null,
          (failure: unknown) => {
            if (failure instanceof Interrupted) return failure.discard ? null : queued;
            if (failure instanceof WrapRefused && failure.permanent) return null;
            if (!(failure instanceof WrapRefused) || entry.recipient === keys.pubkey) {
              error ??= failure;
            }
            return queued;
          },
        ),
      );
      if (queued !== entry) {
        await this.pause();
        this.assertOpen();
      }
    }
    const outbox = (await Promise.all(remaining)).filter(
      (entry): entry is Queued => entry !== null,
    );
    if (
      outbox.every((entry, index) => entry === data.outbox[index])
      && outbox.length === data.outbox.length
    ) return { data, error };
    return { data: { ...data, outbox }, error };
  }

  /**
   * Applies new settings here at once and saves them with their wraps in the
   * outbox, then sends what the relay takes now; the rest goes out on a later
   * sync. Throws only when storage fails.
   */
  private async applySettings(
    data: Persisted,
    update: SettingsUpdate,
    nowMs: number,
    intentId?: string,
    deferSending = false,
  ): Promise<Persisted> {
    let next = data;
    let added: VerifiedFriend[] = [];
    // Anything but off shares, so it needs a current friend list. Friends it finds get
    // their card from this step, at the new level rather than the old one; a first list
    // holds nobody new, see friends().
    if (update.enabled) {
      next = await this.friends(next, nowMs, FRIENDS_REFRESH_MS, false);
      if ((data.friendsAt !== null || missedRound(data)) && next.friendsAt !== data.friendsAt) {
        added = Object.values(next.friends).filter(
          (friend) => data.friends[friend.address]?.pubkey !== friend.pubkey,
        );
      }
    }
    const step = planSettings(
      next.state,
      update,
      Object.values(next.friends),
      nowMs,
      (friend) => this.allowed(friend, nowMs),
      added,
    );
    const settings = step.state.settings!;
    const wire = wireSettings(settings, this.deps.keys.pubkey);
    const messages = step.messages.map((m) => (m.type === 'settings' ? { ...m, settings: wire } : m));
    const queued = await this.queue(messages, nowMs);
    const replaced = new Set(queued.map(({ recipient }) => recipient));
    const waiting = next.outbox.filter(
      ({ recipient, card }) => !replaced.has(recipient) && (update.enabled || card?.level === 'off'),
    );
    next = {
      ...next,
      state: step.state,
      settingsMadeHere: settings.seq,
      suspended: false,
      outbox: [...waiting, ...queued],
    };
    await this.save(next);
    if (deferSending) return next;
    const changing = this.running.size > (intentId ? 1 : 0);
    const newEntries = new Set(queued);
    next = (
      await this.sendOutbox(
        next,
        (kind, entry) => {
          if (changing) return kind === 'withdrawal';
          return kind !== 'area' || newEntries.has(entry);
        },
        intentId,
      )
    ).data;
    await this.save(next);
    return next;
  }

  private checked(data: Persisted, ingested: NearbyState, nowSec: number): Persisted {
    let state = ingested;
    if (
      data.state.settings
      && !data.state.settings.enabled
      && state.settings?.seq === data.state.settings.seq
      && wireSettings(data.state.settings, this.deps.keys.pubkey) !== data.state.settings
    ) state = { ...state, settings: data.state.settings };
    const unchanged = state.settings
      && data.state.settings
      && sameSettings(state.settings, data.state.settings);
    return {
      ...data,
      state,
      checkedAt: nowSec,
      suspended: data.suspended && !!state.settings?.enabled,
      settingsMadeHere: unchanged ? data.settingsMadeHere : null,
    };
  }

  private async adoptIntents(data: Persisted, nowMs: number, until?: string): Promise<Persisted> {
    const intents = await this.loadIntents();
    const end = intents.findIndex((intent) => intent.id === until);
    const left = intents
      .slice(0, end < 0 ? intents.length : end + 1)
      .filter((intent) => intent.id === until || !this.running.has(intent.id));
    if (!left.length) return data;
    const update = this.intended(data, left);
    let next = data;
    if (update) {
      try {
        next = await this.applySettings(data, update, nowMs, until, !until);
      } catch (error) {
        if (!(error instanceof SettingsTooLarge)) throw error;
        await this.discard(left);
        throw error;
      }
    } else {
      await this.save(next);
    }
    await this.discard(left);
    return next;
  }

  private discard(left: Intent[]) {
    const ids = new Set(left.map((intent) => intent.id));
    return this.editIntents((all) => all.filter((intent) => !ids.has(intent.id)));
  }

  /**
   * Matches every listed friend's card. One whose confirmation lapsed keeps
   * their card and episode but matches nothing until confirmed again, so a
   * match that resumes then isn't announced twice.
   */
  private evaluate(data: Persisted, nowMs: number) {
    return evaluate(
      data.state,
      Object.values(data.friends),
      nowMs,
      (friend) => this.allowed(friend, nowMs),
    );
  }

  /** Shows notices, then tells our other devices so they stay quiet. */
  private async announce(data: Persisted, notices: Notice[], nowMs: number): Promise<Persisted> {
    if (!notices.length) return data;
    const scheduled: Notice[] = [];
    for (const notice of notices) {
      // The account changed while this ran: these friends aren't the current account's.
      this.assertOpen();
      if (this.deps.revocations?.has(notice.friend.address)) continue;
      try {
        await this.deps.notify(notice, data.friends[notice.friend.address]);
        scheduled.push(notice);
      } catch {
        // Keep local episode deduplication, leaving other devices free to notify.
      }
    }
    this.assertOpen();
    if (!scheduled.length) return data;
    const step = planNotified(data.state, scheduled, nowMs);
    try {
      return (await this.apply(data, step, nowMs)).data;
    } catch {
      // Shown here already; another device may repeat it, which is the lesser harm.
      return { ...data, state: step.state };
    }
  }

  sync({ manual = false }: SyncOptions = {}): Promise<SyncResult> {
    return this.run(async () => {
      const nowMs = this.now();
      const startedAt = sec(nowMs);
      const { keys } = this.deps;
      let data = await this.removeRevoked(await this.load());
      const pending = (await this.loadIntents()).length > 0 || this.running.size > 0;
      const outboxed = await this.sendOutbox(
        data,
        (kind) => kind === 'withdrawal'
          || (kind === 'settings' && !data.state.settings?.enabled && !pending),
      );
      if (outboxed.data !== data) {
        data = outboxed.data;
        await this.save(data);
      }

      // Our other devices' settings come in before anything is planned on ours.
      // Wraps are backdated, so look back that far past the last fetch.
      const wraps = await this.fetchInbox(data);
      const records = await this.loadRecords();
      const known = this.trusted(data, nowMs);
      const fresh = wraps.filter(
        (wrap) => !(wrap.id in records.seen) || known.has(records.strangers[wrap.id]),
      );
      const incoming = await this.openAll(fresh, startedAt);
      const ingested = ingest(data.state, incoming, keys.pubkey, known);
      data = await this.adoptIntents(this.checked(data, ingested.state, startedAt), nowMs);

      // While sharing is off, the list is only for the screen and for friends who
      // may still hold a card of ours: no API or chain lookups for everyone else.
      // None while a change is on its way in, as it may switch sharing off.
      const changing = (await this.loadIntents()).length > 0 || this.running.size > 0;
      if (
        !changing
        && (manual || data.state.settings?.enabled || mayHoldOurCards(data.state, startedAt))
      ) {
        const maxAgeMs = manual ? FRIENDS_REFRESH_MANUAL_MS : FRIENDS_REFRESH_MS;
        data = await this.friends(data, nowMs, maxAgeMs, !data.suspended);
      }

      // Cards from friends the refresh just verified count at once.
      const friends = this.trusted(data, nowMs);
      const opened = new Set(fresh.map((wrap) => wrap.id));
      const reopened = await this.openAll(
        wraps.filter((wrap) => !opened.has(wrap.id) && friends.has(records.strangers[wrap.id])),
        startedAt,
      );
      const late = [
        ...incoming.filter(({ id }) => friends.has(ingested.strangers[id])),
        ...reopened,
      ];
      if (late.length) {
        data = { ...data, state: ingest(data.state, late, keys.pubkey, friends).state };
      }
      const areas = changing || this.running.size
        ? { data, error: null }
        : await this.sendOutbox(data, (kind) => kind !== 'withdrawal' || pending);
      data = areas.data;
      const evaluated = data.suspended || changing || this.running.size
        ? { state: data.state, notices: [] }
        : this.evaluate(data, nowMs);

      const seen: Record<string, number> = {};
      const strangers: Record<string, string> = {};
      const keepAfter = startedAt - FETCH_LOOKBACK_SEC;
      for (const { id, created_at: createdAt } of wraps) {
        if (createdAt < keepAfter) continue;
        seen[id] = createdAt;
        const stranger = opened.has(id) ? ingested.strangers[id] : records.strangers[id];
        if (stranger && !friends.has(stranger)) strangers[id] = stranger;
      }
      data = { ...data, state: evaluated.state, syncedAt: startedAt };
      await this.save(data);
      await this.saveRecords({ seen, strangers: newestStrangers(strangers, seen, MAX_STRANGERS) });

      data = await this.announce(data, evaluated.notices, nowMs);
      try {
        if (!changing && !data.suspended && !this.running.size) {
          const step = planSettingsRefresh(data.state, nowMs);
          const messages = step.messages.map((m) => (m.type === 'settings' ? { ...m, settings: wireSettings(m.settings, keys.pubkey) } : m));
          data = (await this.apply(data, { ...step, messages }, nowMs)).data;
        }
      } catch {
        // Retried on the next sync.
      }
      await this.save(data);
      // The inbox was read, but our changes still can't get out: report the relay as failing.
      const publishError = outboxed.error ?? areas.error;
      if (publishError) throw publishError;
      return {
        notices: evaluated.notices,
        fetched: incoming.length + reopened.length,
        rejected: ingested.rejected,
      };
    });
  }

  /** A new fix from this device: sends a round if the area needs one, then re-matches. */
  reportArea(area: Area): Promise<Notice[]> {
    return this.run(async () => {
      // A settings change on its way in: no round on the settings it replaces.
      if (this.readBlocked || this.running.size || (await this.loadIntents()).length) return [];
      const nowMs = this.now();
      let data = await this.removeRevoked(await this.load());
      if (data.suspended) return [];
      const limit = await this.precision();
      if (limit === 'unavailable' || limit === 'off') return [];
      data = await this.friends(data, nowMs);
      const friendList = Object.values(data.friends)
        .filter((friend) => this.allowed(friend, nowMs));
      const round = planRound(
        data.state,
        cutArea(area, limit),
        friendList,
        this.deps.keys.pubkey,
        nowMs,
      );
      const applied = await this.apply(data, round, nowMs);
      data = applied.data;
      if (!applied.interrupted && round.messages.length && data.friendsAt === null) {
        data = { ...data, missedRound: data.state.own!.seq };
      }
      if (this.running.size) {
        await this.save(data);
        return [];
      }
      const evaluated = this.evaluate(data, nowMs);
      data = { ...data, state: evaluated.state };
      await this.save(data);
      data = await this.announce(data, evaluated.notices, nowMs);
      await this.save(data);
      return evaluated.notices;
    });
  }

  /**
   * Stores the change at once, outside the call queue, then applies it in
   * turn, to the settings as stored then; a sync ahead of it can take a
   * minute. Its wraps go out now if the relay takes them, else from the outbox
   * on a later sync. If this tab closes before its turn, the next sync of
   * this account applies it, unless another device changed the settings since.
   */
  updateSettings(change: SettingsChange): Promise<SettingsPayload> {
    if (this.isClosed) return Promise.reject(new NearbyClosed());
    const at = this.now();
    changeCount += 1;
    const id = `${at}:${changeCount}:${TAB_ID}`;
    this.running.add(id);
    this.changes.add(id);
    const recorded = this.recordIntent(id, at, change);
    // A rejection must be observed even if an earlier call still holds the queue.
    void recorded.catch(() => undefined);
    return this.run(async () => {
      const intent = await recorded;
      const nowMs = this.now();
      const now = sec(nowMs);
      let data = await this.removeRevoked(await this.load());
      let wraps: NostrEvent[];
      try {
        wraps = await this.fetchInbox(data);
      } catch (error) {
        this.assertOpen();
        if (data.syncedAt === null && !data.state.settings) {
          await this.discard([intent]);
          throw error;
        }
        // Leave the original operation in storage until a complete read can rebase it.
        const intended = this.intended(data, await this.loadIntents());
        if (intended && !intended.enabled && data.state.settings?.enabled) {
          const step = planSettings(data.state, intended, Object.values(data.friends), nowMs);
          const withdrawals = await this.queue(
            step.messages.filter((m) => m.type === 'card'),
            nowMs,
          );
          const waiting = data.outbox.filter(
            (e) => e.card?.level === 'off' && !withdrawals.some((w) => w.recipient === e.recipient),
          );
          const next = {
            ...data,
            state: { ...data.state, highestSeq: step.state.highestSeq },
            outbox: [...waiting, ...withdrawals],
          };
          await this.save(next);
          const sent = await this.sendOutbox(next, (kind) => kind === 'withdrawal');
          if (sent.data !== next) await this.save(sent.data);
        }
        return {
          v: PROTOCOL_VERSION,
          seq: data.state.settings?.seq ?? 0,
          ...(intended ?? editableSettings(data.state.settings)),
        };
      }
      const records = await this.loadRecords();
      const fresh = await this.openAll(
        wraps.filter((w) => !(w.id in records.seen)),
        now,
      );
      const own = fresh.filter(
        ({ opened }) => opened.ok
          && (opened.value.type !== 'card' || opened.value.sender === this.deps.keys.pubkey),
      );
      const { state } = ingest(data.state, own, this.deps.keys.pubkey, new Map());
      data = this.checked(data, state, now);
      const next = await this.adoptIntents(data, nowMs, id);
      return next.state.settings ?? { v: PROTOCOL_VERSION, seq: 0, ...editableSettings(null) };
    }).finally(() => {
      this.running.delete(id);
      this.changes.delete(id);
    });
  }

  private recordIntent(id: string, at: number, change: SettingsChange): Promise<Intent> {
    return chained(this.deps.store, this.intentKey, async () => {
      const data = await this.loadState();
      const intents = await this.loadIntents();
      const base = this.intended(data, intents) ?? editableSettings(data.state.settings);
      const explicit = typeof change !== 'function' && 'operation' in change;
      const update = typeof change === 'function'
        ? change(base)
        : explicit
          ? applyEdit(base, change.operation)
          : change;
      const operations: Operation[] = explicit ? [change.operation] : changes(base, update);
      if (!operations.length) operations.push({ type: 'sharing', enabled: update.enabled });
      const off = operations.some((op) => op.type === 'sharing' && !op.enabled);
      const shrinking = !update.enabled
        && Object.keys(update.levels).length < Object.keys(base.levels).length;
      if (!off && !shrinking) {
        checkSize(update, this.deps.keys.pubkey, Math.max(data.state.highestSeq + 1, at));
      }
      const intent: Intent = {
        id,
        at: explicit ? change.at : at,
        after: explicit ? change.after : (data.state.settings?.seq ?? 0),
        operations: operations.map((op) => ({
          ...op,
          observed: (explicit ? change.observed : undefined) ?? observedValue(base, op),
        })),
      };
      this.assertOpen();
      const encoded = JSON.stringify([...intents, intent]);
      try {
        await this.deps.store.setItem(this.intentKey, encoded);
      } catch (error) {
        if (!off) throw error;
        // The seen-ID cache is expendable when the device has run out of storage.
        this.assertOpen();
        await this.deps.store.removeItem(this.recordsKey);
        this.assertOpen();
        await this.deps.store.setItem(this.intentKey, encoded);
      }
      return intent;
    });
  }

  /**
   * What the screens show: settings, with any change still to come, verified
   * friends and their current episodes.
   */
  snapshot(): Promise<NearbySnapshot> {
    return this.run(async () => {
      const data = await this.load();
      const intents = await this.loadIntents();
      const intended = this.intended(data, intents);
      const trusted = this.trusted(data, this.now());
      const suspended = data.suspended && !intended;
      const state: NearbyState = {
        ...data.state,
        cards: Object.fromEntries(
          Object.entries(data.state.cards).filter(([pubkey]) => trusted.has(pubkey)),
        ),
        settings: intended
          ? { v: PROTOCOL_VERSION, seq: data.state.settings?.seq ?? 0, ...intended }
          : suspended && data.state.settings
            ? { ...data.state.settings, enabled: false }
            : data.state.settings,
      };
      return {
        state,
        friends: Object.fromEntries(
          Object.entries(data.friends).filter(([address]) => !this.deps.revocations?.has(address)),
        ),
        suspended,
        oversized:
          !!state.settings
          && !state.settings.enabled
          && wireSettings(state.settings, this.deps.keys.pubkey) !== state.settings,
        outboxError: this.outbox.error,
        syncedAt: data.syncedAt,
        pending: data.outbox.length + intents.length + Number(!!this.outbox.error),
      };
    });
  }

  /**
   * Drops the relay connections, e.g. when the page is hidden; calls redial.
   * Waits for the calls already running, which would fail without them.
   */
  disconnect(): Promise<void> {
    return chained(this.deps.store, this.storeKey, async () => this.deps.inbox.disconnect());
  }

  /**
   * For good, e.g. on an account switch: calls still running stop before
   * saving or notifying. A settings change still waiting is left to the next
   * service for this account.
   */
  close(): void {
    this.closed = true;
    this.unsubscribe?.();
    this.changes.forEach((id) => this.running.delete(id));
    this.changes.clear();
    this.deps.inbox.close();
  }
}
