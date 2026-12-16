import type { Filter } from 'nostr-tools/filter';
import type { EventTemplate, NostrEvent, VerifiedEvent } from 'nostr-tools/pure';
import { AbstractRelay } from 'nostr-tools/abstract-relay';

import { waitForAuthChallenge } from '@/features/chat/nostr/auth-challenge';
import { type NearbyIdentity, NearbyKind } from './protocol';

/** The account's Nostr identity: it signs AUTH here, and the service wraps and opens with it. */
export interface Keys {
  identity: NearbyIdentity;
  pubkey: string;
}

export type Authorize = () => void | Promise<() => void>;

/** The relay holding our gift wraps: anything that can store and serve them. */
export interface Inbox {
  /** Rejects with {@link WrapRefused} when the relay answered no, else when it never answered. */
  publish(wrap: NostrEvent, authorize?: Authorize): Promise<void>;
  /** Every gift wrap addressed to us with `created_at >= since` (all of them without `since`). */
  fetch(since?: number): Promise<NostrEvent[]>;
  /**
   * Drops the connections; the next call opens new ones. For when the app goes
   * to the background, after which a socket may be dead without knowing it.
   */
  disconnect(): void;
  /** For good: later calls reject. */
  close(): void;
}

/** groups_relay's default `max_limit`. */
const PAGE_SIZE = 500;
/**
 * Pages one fetch reads at most, about 5,000 wraps. An inbox that needs more
 * fails the read rather than cut the list, which could drop another device's
 * Off. A three-day inbox with 200 friends sharing holds about 3,600.
 */
export const MAX_FETCH_PAGES = 10;
const CHALLENGE_WAIT_MS = 3000;
/** For a connect, an OK, or the next event of a page. */
const ANSWER_WAIT_MS = 15_000;
/**
 * A whole page, however steadily its events come: 500 wraps are about 1 MB,
 * which a slow link needs a while for, but a relay that trickles forever must fail.
 */
const PAGE_WAIT_MS = 120_000;

/**
 * NIP-01 prefixes of a refusal that sending the same wrap again can't change.
 * Anything else (`error:`, `rate-limited:`, `auth-required:`, or no prefix, as
 * relay_builder sends a failed database write) may go through on a later try.
 */
const PERMANENT_REFUSAL = /^(invalid|restricted|blocked|pow):/;

/** The relay works but won't take this wrap, e.g. because the recipient's inbox is full. */
export class WrapRefused extends Error {
  /** False when the relay may take the same wrap later, e.g. after an internal error. */
  readonly permanent: boolean;

  constructor(reason: string) {
    super(reason);
    this.permanent = PERMANENT_REFUSAL.test(reason);
  }
}

/** Each wrap's signatures are checked where it is opened (`unwrap`), not twice. */
const acceptAll = (event: NostrEvent): event is VerifiedEvent => !!event;

/**
 * nostr-tools' fake-EOSE timer, which it clears only on an EOSE: left running
 * after a CLOSED or a timeout, it holds the process open.
 */
const eoseTimerOf = (sub: unknown): ReturnType<typeof setTimeout> | undefined => (
  (sub as { eoseTimeoutHandle?: ReturnType<typeof setTimeout> }).eoseTimeoutHandle
);

/**
 * The socket of a relay whose connect timed out. nostr-tools leaves it
 * dialling, and its own close() only closes an open socket.
 */
const socketOf = (relay: AbstractRelay): { close(): void } | undefined => (
  (relay as unknown as { ws?: { close(): void } }).ws
);

/** One socket, redialled on demand; concurrent callers share a dial. */
class Connection {
  private relay: AbstractRelay | null = null;

  private dialling: Promise<AbstractRelay> | null = null;

  private shutDown = false;

  constructor(
    private readonly url: string,
    private readonly timeoutMs: number,
  ) {}

  get(): Promise<AbstractRelay> {
    if (this.shutDown) return Promise.reject(new Error('inbox closed'));
    if (this.relay?.connected) return Promise.resolve(this.relay);
    this.dialling ??= this.dial().finally(() => {
      this.dialling = null;
    });
    return this.dialling;
  }

  private async dial(): Promise<AbstractRelay> {
    const relay = new AbstractRelay(this.url, {
      verifyEvent: acceptAll,
      websocketImplementation: WebSocket,
    });
    relay.publishTimeout = this.timeoutMs;
    this.relay = relay;
    try {
      await relay.connect({ timeout: this.timeoutMs });
    } catch (error) {
      // Else a socket that opens late stays open, with nothing left to close it.
      try {
        socketOf(relay)?.close();
      } catch {
        // Already closed.
      }
      if (this.relay === relay) this.relay = null;
      throw error;
    }
    if (this.relay !== relay) {
      relay.close();
      throw new Error('closed while connecting');
    }
    return relay;
  }

  /** Drops the socket; the next call dials a new one. */
  close(): void {
    const { relay } = this;
    this.relay = null;
    // Closing a relay that never opened would leave its socket dialling; dial() closes that one.
    if (relay?.connected) relay.close();
  }

  /** For good: work still running for a closed inbox must not dial again. */
  shutdown(): void {
    this.shutDown = true;
    this.close();
  }
}

/**
 * Our inbox on the nearby relay (groups_relay `features/private-inbox`). It
 * serves a gift wrap only to its `p` recipient after NIP-42 AUTH, so reads log
 * in. Publishing uses a second connection that never does: on a logged-in one
 * the relay would learn who sent each wrap, which the wrap itself hides.
 */
export class NearbyRelay implements Inbox {
  private readonly reader: Connection;

  private readonly writer: Connection;

  constructor(
    url: string,
    private readonly keys: Keys,
    private readonly pageSize = PAGE_SIZE,
    private readonly timeoutMs = ANSWER_WAIT_MS,
    private readonly pageTimeoutMs = PAGE_WAIT_MS,
  ) {
    this.reader = new Connection(url, timeoutMs);
    this.writer = new Connection(url, timeoutMs);
  }

  private readonly sign = async (template: EventTemplate): Promise<VerifiedEvent> => (
    this.keys.identity.signEvent(template) as Promise<VerifiedEvent>
  );

  private async authenticated(): Promise<AbstractRelay> {
    const relay = await this.reader.get();
    if (!(await waitForAuthChallenge(relay, CHALLENGE_WAIT_MS))) {
      throw new Error('relay sent no AUTH challenge');
    }
    await relay.auth(this.sign);
    return relay;
  }

  async publish(wrap: NostrEvent, authorize?: Authorize): Promise<void> {
    const relay = await this.writer.get();
    const check = authorize?.();
    if (check) {
      const authorizeNow = await check;
      authorizeNow();
    }
    try {
      await relay.publish(wrap);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // NIP-01: the relay already has it.
      if (relay.connected && reason.startsWith('duplicate:')) return;
      if (relay.connected && reason !== 'publish timed out') throw new WrapRefused(reason);
      // No answer: the socket may be dead without knowing it, so the next call redials.
      this.writer.close();
      throw error;
    }
  }

  async fetch(since?: number): Promise<NostrEvent[]> {
    const byId = new Map<string, NostrEvent>();
    let until: number | undefined;
    let boundary: string[] = [];
    // A relay capped at one cannot distinguish a single wrap from a crowded second.
    let minCapacity = Math.min(2, this.pageSize);
    for (let pages = 0; ; pages += 1) {
      if (pages === MAX_FETCH_PAGES) throw new Error('inbox too large');
      const filter: Filter = {
        kinds: [NearbyKind.GiftWrap],
        '#p': [this.keys.pubkey],
        limit: this.pageSize,
      };
      if (since !== undefined) filter.since = since;
      if (until !== undefined) filter.until = until;
      const page = await this.query(filter);
      const ids = new Set(page.map((event) => event.id));
      if (!boundary.every((id) => ids.has(id))) {
        throw new Error('missing inbox page boundary');
      }
      if (!page.length) break;
      minCapacity = Math.max(minCapacity, ids.size);
      for (const event of page) byId.set(event.id, event);
      const oldest = Math.min(...page.map((event) => event.created_at));
      if (!Number.isSafeInteger(oldest) || oldest <= 0) throw new Error('invalid inbox timestamp');
      if (oldest === until) {
        // Inclusive pagination cannot prove a saturated second contains no more wraps.
        if (page.length >= minCapacity) throw new Error('ambiguous inbox page');
        if (byId.size === 1 && oldest !== since) {
          const older = await this.query({ ...filter, until: oldest - 1 });
          if (older.length) throw new Error('ambiguous inbox page');
        }
        break;
      }
      until = oldest;
      boundary = page.filter((event) => event.created_at === oldest).map((event) => event.id);
    }
    return [...byId.values()];
  }

  private async query(filter: Filter, retried = false): Promise<NostrEvent[]> {
    let relay: AbstractRelay;
    try {
      relay = await this.authenticated();
    } catch (error) {
      this.reader.close();
      throw error;
    }
    return new Promise((resolve, reject) => {
      const events: NostrEvent[] = [];
      let received = 0;
      let settled = false;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(idle);
        clearTimeout(whole);
        clearTimeout(eoseTimerOf(sub));
        finish();
      };
      const silent = () => settle(() => {
        this.reader.close();
        reject(new Error('relay did not answer'));
      });
      // Silence fails a read, not a slow link: each event restarts the wait.
      let idle = setTimeout(silent, this.timeoutMs);
      const whole = setTimeout(silent, this.pageTimeoutMs);
      const sub = relay.subscribe([filter], {
        // nostr-tools fakes an EOSE after 4.4 s by default: a slow or dead relay
        // would look like an empty inbox, and the next sync would skip what it held.
        // Ours fail the read first.
        eoseTimeout: this.pageTimeoutMs + this.timeoutMs,
        // nostr-tools silently filters events outside the requested time range.
        receivedEvent: () => {
          received += 1;
        },
        onevent: (event) => {
          events.push(event);
          // Else a relay could fill memory for as long as the page wait lasts.
          if (filter.limit !== undefined && events.length > filter.limit) {
            settle(() => {
              sub.close();
              this.reader.close();
              reject(new Error('relay ignored inbox limit'));
            });
            return;
          }
          clearTimeout(idle);
          idle = setTimeout(silent, this.timeoutMs);
        },
        oneose: () => {
          settle(() => {
            sub.close();
            if (received !== events.length) reject(new Error('relay ignored inbox filter'));
            else resolve(events);
          });
        },
        onclose: (reason) => {
          settle(() => {
            // An AUTH that was refused or raced the REQ: retry once on a new connection.
            if (!retried && reason.startsWith('auth-required')) {
              this.reader.close();
              this.query(filter, true).then(resolve, reject);
            } else {
              reject(new Error(reason || 'subscription closed'));
            }
          });
        },
      });
    });
  }

  disconnect(): void {
    this.reader.close();
    this.writer.close();
  }

  close(): void {
    this.reader.shutdown();
    this.writer.shutdown();
  }
}
