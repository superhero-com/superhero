/**
 * The friends-nearby state machine. It does no crypto: plans return plain
 * messages, and `ingest` takes messages already opened. The service wraps and
 * opens them with the account's key, so the web app can share this file.
 * Keep it in a style both repos' linters accept: no `for…of`, no `continue`,
 * no snake_case variables, a `// no default` on switches, and every function
 * defined above its first use.
 */
import {
  type Area,
  type AreaCopy,
  CARD_LIFETIME_SEC,
  type CardPayload,
  cardArea,
  cutChanged,
  type Episode,
  isFullRefresh,
  isNewer,
  levelFor,
  type MatchLevel,
  matchFor,
  minLevel,
  NO_EPISODE,
  nextSeq,
  type Opened,
  type OpenFailure,
  type Outgoing,
  OWN_AREA_MAX_AGE_SEC,
  PROTOCOL_VERSION,
  rank,
  type SettingsPayload,
  applyNotified,
  cutArea,
  shouldPublishArea,
  shouldRefreshSettings,
  stepEpisode,
  withdrawn,
} from './protocol';

/** A mutual follow whose Nostr key was verified on-chain. */
export interface Friend {
  address: string;
  pubkey: string;
}

/**
 * Everything one account's devices agree on through self copies, plus what
 * this device received.
 */
export interface NearbyState {
  v: 1;
  /** Highest seq any of our devices used; seeds the next one. */
  highestSeq: number;
  settings: SettingsPayload | null;
  /** Seconds: when this device last sent the settings, for the daily resend. */
  settingsSentAt: number | null;
  /** Newest self copy of our area, from whichever device sent it. */
  own: (AreaCopy & { seq: number }) | null;
  /** Newest card per friend pubkey. */
  cards: Record<string, CardPayload>;
  /** Per friend address. */
  episodes: Record<string, Episode>;
}

export const INITIAL_STATE: NearbyState = {
  v: 1,
  highestSeq: 0,
  settings: null,
  settingsSentAt: null,
  own: null,
  cards: {},
  episodes: {},
};

/** Settings before the user ever opened the screen: off, with Country preset. */
export const DEFAULT_SETTINGS: Omit<SettingsPayload, 'v' | 'seq'> = {
  enabled: false,
  default_level: 'country',
  levels: {},
};

/** Stored settings as the screen edits them; the preset until any device saved some. */
export function editableSettings(
  settings: SettingsPayload | null,
): Omit<SettingsPayload, 'v' | 'seq'> {
  if (!settings) return { ...DEFAULT_SETTINGS, levels: {} };
  return {
    enabled: settings.enabled,
    default_level: settings.default_level,
    levels: settings.levels,
  };
}

/**
 * Whether friends may still hold a card of ours: every card any of our
 * devices sent expires one card lifetime after the newest round.
 */
export function mayHoldOurCards(state: Pick<NearbyState, 'own'>, nowSec: number): boolean {
  return state.own !== null && nowSec - state.own.at < CARD_LIFETIME_SEC;
}

export interface Notice {
  friend: Friend;
  level: Exclude<MatchLevel, 'none'>;
  cardSeq: number;
}

export interface Step {
  state: NearbyState;
  /** Messages to wrap and publish, in order. */
  messages: Outgoing[];
}

/** A fetched gift wrap, once opened with our key. */
export interface Incoming {
  /** The wrap's event id. */
  id: string;
  opened: Opened;
}

export interface Ingested {
  state: NearbyState;
  rejected: Partial<Record<OpenFailure | 'not-friend', number>>;
  /** Wrap id → sender of cards from keys that aren't verified friends (yet). */
  strangers: Record<string, string>;
}

const sec = (ms: number) => Math.floor(ms / 1000);

/**
 * Seconds a message with this seq is dated from: now, or its seq when that
 * runs ahead of the clock (it follows the highest seq of any of our devices).
 * Expiries count from here, so a card is never already expired at its seq.
 */
const sentAt = (seq: number, now: number) => Math.max(now, sec(seq));

const card = (area: Area, seq: number, validUntil: number): CardPayload => ({
  ...area,
  v: PROTOCOL_VERSION,
  seq,
  valid_until: validUntil,
});

const cardFor = (recipient: string, payload: CardPayload): Outgoing => ({
  type: 'card',
  recipient,
  card: payload,
});

const areaOf = ({
  level, country, city, neighborhood,
}: CardPayload): Area => {
  const area: Area = { level };
  if (country !== undefined) area.country = country;
  if (city !== undefined) area.city = city;
  if (neighborhood !== undefined) area.neighborhood = neighborhood;
  return area;
};

// Two devices can independently allocate the same seq before either sees the other.
export function mergeSettings(first: SettingsPayload, second: SettingsPayload): SettingsPayload {
  if (first.seq !== second.seq) return first.seq > second.seq ? first : second;
  const addresses = new Set([...Object.keys(first.levels), ...Object.keys(second.levels)]);
  const levels: SettingsPayload['levels'] = {};
  [...addresses].sort().forEach((address) => {
    levels[address] = minLevel(
      first.levels[address] ?? first.default_level,
      second.levels[address] ?? second.default_level,
    );
  });
  return {
    ...first,
    enabled: first.enabled && second.enabled,
    default_level: minLevel(first.default_level, second.default_level),
    levels,
  };
}

function compareAreas(a: Area, b: Area): number {
  if (a.level !== b.level) return rank(a.level) - rank(b.level);
  const key = (area: Area) => [area.country, area.city, area.neighborhood].join('/');
  const left = key(a);
  const right = key(b);
  return left === right ? 0 : left < right ? -1 : 1;
}

function preferCard(candidate: CardPayload, stored?: CardPayload): boolean {
  if (!stored || candidate.seq !== stored.seq) return isNewer(candidate, stored);
  const order = compareAreas(candidate, stored)
    || candidate.valid_until - stored.valid_until
    || (candidate.refreshed_at ?? 0) - (stored.refreshed_at ?? 0);
  return order < 0;
}

function preferCopy(candidate: CardPayload, own: NearbyState['own']): boolean {
  if (candidate.level === 'off') return false;
  if (!own) return true;
  if (candidate.seq !== own.seq) return candidate.seq > own.seq;
  const order = compareAreas(candidate, own.area)
    || (candidate.refreshed_at ?? sec(candidate.seq)) - own.refreshedAt;
  return order < 0;
}

export function ingest(
  state: NearbyState,
  incoming: readonly Incoming[],
  me: string,
  friendsByPubkey: ReadonlyMap<string, string>,
): Ingested {
  const next: NearbyState = {
    ...state,
    cards: { ...state.cards },
    episodes: { ...state.episodes },
  };
  const rejected: Ingested['rejected'] = {};
  const strangers: Record<string, string> = {};
  const reject = (reason: OpenFailure | 'not-friend') => {
    rejected[reason] = (rejected[reason] ?? 0) + 1;
  };

  incoming.forEach(({ id, opened }) => {
    if (opened.ok === false) {
      reject(opened.reason);
      return;
    }
    const message = opened.value;
    switch (message.type) {
      case 'card': {
        if (message.sender === me) {
          next.highestSeq = Math.max(next.highestSeq, message.card.seq);
          if (preferCopy(message.card, next.own)) {
            // A copy without the field is from a build whose every round was a full refresh.
            const { seq, refreshed_at: refreshedAt = sec(seq) } = message.card;
            next.own = {
              area: areaOf(message.card), at: sec(seq), seq, refreshedAt,
            };
          }
        } else if (!friendsByPubkey.has(message.sender)) {
          reject('not-friend');
          strangers[id] = message.sender;
        } else if (preferCard(message.card, next.cards[message.sender])) {
          next.cards[message.sender] = message.card;
        }
        break;
      }
      case 'settings':
        next.highestSeq = Math.max(next.highestSeq, message.settings.seq);
        next.settings = next.settings
          ? mergeSettings(next.settings, message.settings)
          : message.settings;
        break;
      case 'notified': {
        const { record } = message;
        next.highestSeq = Math.max(next.highestSeq, record.seq);
        next.episodes[record.friend] = applyNotified(
          next.episodes[record.friend] ?? NO_EPISODE,
          record,
        );
        break;
      }
      // no default
    }
  });
  return { state: next, rejected, strangers };
}

/**
 * Matches every friend's card against our newest area, cut to the level we
 * share with that friend, and returns who to announce. Drops expired cards and
 * anyone who is no longer a friend. A friend `canMatch` refuses, e.g. one not
 * confirmed lately, keeps their card and episode but matches nothing.
 */
export function evaluate<F extends Friend>(
  state: NearbyState,
  friends: readonly F[],
  nowMs: number,
  canMatch: (friend: F) => boolean = () => true,
): { state: NearbyState; notices: Notice[] } {
  const now = sec(nowMs);
  const cards: Record<string, CardPayload> = {};
  const episodes: Record<string, Episode> = {};
  const notices: Notice[] = [];
  const { settings } = state;

  friends.forEach((friend) => {
    const stored = state.cards[friend.pubkey];
    if (stored && stored.valid_until > now) cards[friend.pubkey] = stored;
    const match = settings?.enabled && cards[friend.pubkey] && canMatch(friend)
      ? matchFor(state.own, stored, levelFor(settings, friend.address), now)
      : 'none';
    const step = stepEpisode(state.episodes[friend.address] ?? NO_EPISODE, match, now);
    if (step.episode.startedAt !== null) episodes[friend.address] = step.episode;
    if (step.notify && match !== 'none') {
      notices.push({ friend, level: match, cardSeq: stored.seq });
    }
  });
  return { state: { ...state, cards, episodes }, notices };
}

/**
 * A round for a new fix: a full self copy to `me`, our own pubkey, then a
 * card cut to their level for each friend whose cut changed, or for every
 * friend when a full refresh is due.
 */
export function planRound(
  state: NearbyState,
  area: Area,
  friends: readonly Friend[],
  me: string,
  nowMs: number,
): Step {
  const now = sec(nowMs);
  const { settings, own } = state;
  if (!settings?.enabled || !shouldPublishArea(area, own, now)) {
    return { state, messages: [] };
  }
  const seq = nextSeq(nowMs, state.highestSeq);
  const validUntil = sentAt(seq, now) + CARD_LIFETIME_SEC;
  const full = own === null || isFullRefresh(own, now);
  const toFriends = friends.flatMap((friend) => {
    const level = levelFor(settings, friend.address);
    const cut = cutArea(area, level);
    if (cut.level === 'off' || (!full && !cutChanged(area, own.area, level))) return [];
    return [cardFor(friend.pubkey, card(cut, seq, validUntil))];
  });
  const refreshedAt = full ? sec(seq) : own.refreshedAt;
  return {
    state: {
      ...state,
      highestSeq: seq,
      own: {
        area, at: sec(seq), seq, refreshedAt,
      },
    },
    messages: [
      cardFor(me, { ...card(area, seq, validUntil), refreshed_at: refreshedAt }),
      ...toFriends,
    ],
  };
}

/** Our newest area, unless it is too old, cut to each friend's level. */
function currentCards(
  { own, settings }: NearbyState,
  friends: readonly Friend[],
  seq: number,
  now: number,
): Outgoing[] {
  if (!settings || !own || sentAt(seq, now) - own.at >= OWN_AREA_MAX_AGE_SEC) return [];
  return friends.flatMap((friend) => {
    const cut = cardArea(own.area, settings, friend.address);
    if (cut.level === 'off') return [];
    return [cardFor(friend.pubkey, card(cut, seq, own.at + CARD_LIFETIME_SEC))];
  });
}

/**
 * Saves new settings for every device and applies them at once: friends
 * switched to off get an 'off' card, and friends whose level changed get a
 * card at the new level from our newest area, so a coarser level doesn't wait
 * 12 hours to take effect. So do friends in `added`, found just now, who hold
 * no card from us yet. The others keep the card they have. Only friends
 * `canShare` allows get an area; anyone may get an 'off' card.
 */
export function planSettings<F extends Friend>(
  state: NearbyState,
  update: Omit<SettingsPayload, 'v' | 'seq'>,
  friends: readonly F[],
  nowMs: number,
  canShare: (friend: F) => boolean = () => true,
  added: readonly F[] = [],
): Step {
  const now = sec(nowMs);
  const seq = nextSeq(nowMs, state.highestSeq);
  const settings: SettingsPayload = {
    v: PROTOCOL_VERSION,
    seq,
    enabled: update.enabled,
    default_level: update.default_level,
    levels: { ...update.levels },
  };

  const off = new Set(
    withdrawn(
      state.settings,
      settings,
      friends.map((f) => f.address),
    ),
  );
  const offCard = card({ level: 'off' }, seq, sentAt(seq, now) + CARD_LIFETIME_SEC);
  const offCards = friends
    .filter((friend) => off.has(friend.address))
    .map((friend) => cardFor(friend.pubkey, offCard));
  const before = state.settings;
  const fresh = new Set(added.map((friend) => friend.address));
  const changed = (friend: Friend) => (
    fresh.has(friend.address)
    || (before ? levelFor(before, friend.address) : 'off') !== levelFor(settings, friend.address)
  );
  const shown = friends.filter(
    (friend) => !off.has(friend.address) && changed(friend) && canShare(friend),
  );
  return {
    state: {
      ...state, highestSeq: seq, settings, settingsSentAt: now,
    },
    messages: [
      { type: 'settings', settings },
      ...offCards,
      ...currentCards({ ...state, settings }, shown, seq, now),
    ],
  };
}

/**
 * 'Off' cards for friends who may hold a card of ours but get no more: they
 * left the friend list, or sharing is off. Without one, their last card keeps
 * showing our area for up to 12 hours.
 */
export function planGone(
  state: NearbyState,
  gone: readonly Friend[],
  nowMs: number,
  confirmedRemoval = false,
): Step {
  const now = sec(nowMs);
  // A confirmed block can interrupt the first round before its self copy is saved.
  if (!gone.length || (!confirmedRemoval && !mayHoldOurCards(state, now))) {
    return { state, messages: [] };
  }
  const seq = nextSeq(nowMs, state.highestSeq);
  const off = card({ level: 'off' }, seq, sentAt(seq, now) + CARD_LIFETIME_SEC);
  const messages = gone.map((friend) => cardFor(friend.pubkey, off));
  return { state: { ...state, highestSeq: seq }, messages };
}

/**
 * Cards for people who just became friends; the next round can be six hours
 * away. While sharing is off they get an 'off' card instead, if they may hold
 * a card of ours: another device that knew them before this one did may have
 * sent it, and a switch to off from here reached only the friends this device
 * knew.
 */
export function planNewFriends(state: NearbyState, added: readonly Friend[], nowMs: number): Step {
  if (!state.settings?.enabled) return planGone(state, added, nowMs);
  const seq = nextSeq(nowMs, state.highestSeq);
  const messages = currentCards(state, added, seq, sec(nowMs));
  return messages.length ? { state: { ...state, highestSeq: seq }, messages } : { state, messages };
}

/**
 * Settings expire with their wrap; a device that comes later still needs them.
 * Each device sends them again a day after it last did, or after they were
 * made: unchanged and with their seq, so the copy supersedes nothing.
 */
export function planSettingsRefresh(state: NearbyState, nowMs: number): Step {
  const { settings } = state;
  const now = sec(nowMs);
  if (!settings || !shouldRefreshSettings(state.settingsSentAt ?? sec(settings.seq), now)) {
    return { state, messages: [] };
  }
  return { state: { ...state, settingsSentAt: now }, messages: [{ type: 'settings', settings }] };
}

/** Self copies telling our other devices these notifications were shown here. */
export function planNotified(state: NearbyState, notices: readonly Notice[], nowMs: number): Step {
  let { highestSeq } = state;
  const messages = notices.map((notice): Outgoing => {
    highestSeq = nextSeq(nowMs, highestSeq);
    return {
      type: 'notified',
      record: {
        v: PROTOCOL_VERSION,
        seq: highestSeq,
        friend: notice.friend.address,
        card_seq: notice.cardSeq,
        level: notice.level,
      },
    };
  });
  return { state: { ...state, highestSeq }, messages };
}
