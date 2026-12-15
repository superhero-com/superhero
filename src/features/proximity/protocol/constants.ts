/**
 * Friend-nearby protocol v1. The normative spec and test vectors are published
 * in superhero-developer-docs (social/friends-nearby); keep both in step.
 */
export const PROTOCOL_VERSION = 1;

export const NearbyKind = {
  Card: 24140,
  Settings: 24141,
  Notified: 24142,
  Seal: 13,
  GiftWrap: 1059,
} as const;

/** S2 levels behind the city (~324 km²) and neighborhood (~5 km²) detail. */
export const S2_LEVEL = { city: 9, neighborhood: 12 } as const;

export const CARD_LIFETIME_SEC = 12 * 3600;
/**
 * Every friend gets a card in the first round this long after the last round
 * that sent every friend one; in between, only friends whose cut changed.
 */
export const REFRESH_AFTER_SEC = 6 * 3600;
/** Own area older than this no longer matches anything. */
export const OWN_AREA_MAX_AGE_SEC = 12 * 3600;
/** A coarser fix may not replace a finer area younger than this. */
export const FINER_AREA_HOLD_SEC = 3600;
/** A match episode ends after this long without any match. */
export const EPISODE_GAP_SEC = 24 * 3600;
/**
 * Every wrap expires on the relay this long after it is sent, whatever it
 * holds: an expiry per kind would tell the relay what each wrap is.
 */
export const WRAP_LIFETIME_SEC = 3 * 86400;
/**
 * Settings are sent again, unchanged and with their seq, once this device sent
 * them this long ago.
 */
export const SETTINGS_REFRESH_AFTER_SEC = 86400;
/**
 * How far ahead of the receiver's clock a seq or expiry may be. Without a bound
 * one device with a fast clock would block every later message from that key.
 */
export const CLOCK_SKEW_SEC = 3600;
/**
 * NIP-59 backdates seals and wraps by up to this much. A wrap not published
 * within it is wrapped again, or a receiver's `since` would miss it.
 */
export const WRAP_TIME_JITTER_SEC = 3600;
/** A fetch reaches back this far before the last one: backdating plus a sender's lagging clock. */
export const FETCH_LOOKBACK_SEC = WRAP_TIME_JITTER_SEC + CLOCK_SKEW_SEC;

/** Cards and notified records serialise to exactly this many bytes. */
export const RUMOR_SIZE = 512;
/** Settings pad to a multiple of this. */
export const RUMOR_BLOCK = 512;

/** Largest fix accuracy radius that still supports each level. */
export const MAX_ACCURACY_M = { neighborhood: 1000, city: 20000 } as const;
