/**
 * Nostr client — ported from
 * `superhero-app/src/features/chat/nostr/nostr-client.ts`.
 *
 * Wraps `nostr-tools/pool`'s `SimplePool`: subscriptions, publish, fetch, with a
 * small on/off/emit event surface. Verbose `console.*` diagnostics from the app
 * are removed for the web build's no-console rule; behaviour is unchanged.
 *
 * Custody: the signing key flows through a revocable
 * `NostrIdentityProvider` (see `../identity`), never a raw `UserKeys`. Publishing
 * signs via `identity.signEvent`, so once the session is locked the provider
 * rejects and this client can no longer sign — no retained private key.
 */
import { SimplePool, type SubscribeManyParams } from 'nostr-tools/pool';
import type { EventTemplate, VerifiedEvent } from 'nostr-tools/pure';
import type { Filter } from 'nostr-tools/filter';
import { normalizeURL } from 'nostr-tools/utils';
import { Timing } from '../core/constants';
import type {
  NostrEvent, NostrFilter, RelayDict,
} from '../core/types';
import type { NostrIdentityProvider } from '../identity/nostr-identity';
import { RelayPublishError, type RelayRejection } from './relay-publish-error';

export type NostrClientEvents = {
  event: (event: NostrEvent) => void;
  connected: (relay: string) => void;
  disconnected: (relay: string) => void;
  error: (error: Error) => void;
  eose: (subId: string) => void;
};

/** Copy only the known filter fields into a fresh plain object. */
function cleanFilters(filters: NostrFilter[]): Filter[] {
  return filters
    .filter((f) => f && typeof f === 'object')
    .map((f) => {
      const clean: Filter = {};
      if (f.ids) clean.ids = f.ids;
      if (f.authors) clean.authors = f.authors;
      if (f.kinds) clean.kinds = f.kinds;
      if (f['#e']) clean['#e'] = f['#e'];
      if (f['#p']) clean['#p'] = f['#p'];
      if (f.since) clean.since = f.since;
      if (f.until) clean.until = f.until;
      if (f.limit) clean.limit = f.limit;
      return clean;
    });
}

/** How the pool reports a failed AUTH for a subscription. */
const AUTH_FAILED = 'auth was required and attempted, but failed with: ';

/**
 * Whether a live subscription that closed for `reason` should be opened again.
 * A relay's own refusal carries a NIP-01 prefix ("restricted: …"); the pool's
 * reasons for a lost socket don't. A subscription that was `reopened` reached
 * the relay before, so failing to connect now means the network, not a relay
 * that was never up.
 */
function shouldReopen(reason: string, reopened: boolean): boolean {
  // Retry an AUTH that timed out or lost its socket, not one the relay refused.
  if (reason.startsWith(AUTH_FAILED)) {
    const cause = reason.slice(AUTH_FAILED.length).replace(/^Error: /, '');
    return cause === 'auth timed out' || cause.startsWith('relay connection ');
  }
  // A refusal, including an auth-required after the pool already authenticated.
  if (/^[a-z-]+:/.test(reason)) return false;
  // The pool closes every subscription on a socket it loses.
  if (reason.startsWith('relay connection ')) return true;
  return reopened;
}

let subCounter = 0;
function generateSubscriptionId(): string {
  subCounter += 1;
  return `sub_${Date.now()}_${subCounter}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Resolve as soon as ANY relay's publish fulfills; reject only when they all
 * reject, with a {@link RelayPublishError} that keeps each relay's own reason.
 * `promises[i]` belongs to `relays[i]` (the pool maps them in order).
 * `Promise.any` equivalent for the repo's pre-ES2021 TS lib target.
 */
function firstResolved<T>(relays: string[], promises: Promise<T>[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (promises.length === 0) {
      reject(new Error('no relays to publish to'));
      return;
    }
    const rejections: RelayRejection[] = [];
    let pending = promises.length;
    promises.forEach((p, i) => p.then(resolve, (error: unknown) => {
      // The pool rejects with an Error for a relay's `OK false` and with a plain
      // string ("connection failure: …") when the socket never opened.
      rejections[i] = {
        relay: relays[i],
        reason: error instanceof Error ? error.message : String(error),
      };
      pending -= 1;
      if (pending === 0) reject(new RelayPublishError(rejections));
    }));
  });
}

export class NostrClient {
  private pool: SimplePool;

  private identity: NostrIdentityProvider;

  private relays: RelayDict;

  private subscriptions: Map<string, { close(): void }>;

  private eventHandlers: Map<keyof NostrClientEvents, Set<(...args: unknown[]) => void>>;

  constructor(identity: NostrIdentityProvider, relays: RelayDict) {
    this.identity = identity;
    this.relays = relays;
    this.subscriptions = new Map();
    this.eventHandlers = new Map();
    // No pool reconnect: it re-sends REQs before AUTH, which the relay refuses, and
    // resumes them from the newest event seen, which one future-dated DM pushes past
    // every new one. subscribe() reopens after a lost socket instead.
    this.pool = new SimplePool();
    this.pool.onRelayConnectionSuccess = (url) => this.emit('connected', url);
    this.pool.onRelayConnectionFailure = (url) => this.emit('disconnected', url);
  }

  private signAuth = async (template: EventTemplate): Promise<VerifiedEvent> => (
    await this.identity.signEvent(template) as unknown as VerifiedEvent
  );

  on<K extends keyof NostrClientEvents>(event: K, handler: NostrClientEvents[K]): void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, new Set());
    }
    this.eventHandlers.get(event)!.add(handler as (...args: unknown[]) => void);
  }

  off<K extends keyof NostrClientEvents>(event: K, handler: NostrClientEvents[K]): void {
    this.eventHandlers.get(event)?.delete(handler as (...args: unknown[]) => void);
  }

  private emit<K extends keyof NostrClientEvents>(
    event: K,
    ...args: Parameters<NostrClientEvents[K]>
  ): void {
    this.eventHandlers.get(event)?.forEach((handler) => {
      try {
        handler(...args);
      } catch {
        // a throwing listener must not break fan-out to the others
      }
    });
  }

  updateRelays(relays: RelayDict): void {
    this.relays = relays;
  }

  private getReadRelays(): string[] {
    return Object.entries(this.relays)
      .filter(([, config]) => config.read)
      .map(([url]) => url);
  }

  /** Whether `url` is still a read relay, however either is spelled. */
  private readsFrom(url: string): boolean {
    const relay = normalizeURL(url);
    return this.getReadRelays().some((read) => normalizeURL(read) === relay);
  }

  private getWriteRelays(): string[] {
    return Object.entries(this.relays)
      .filter(([, config]) => config.write)
      .map(([url]) => url);
  }

  /** Fetch stored events for the given filters (one query per filter). */
  async fetchEvents(filters: NostrFilter[]): Promise<NostrEvent[]> {
    const readRelays = this.getReadRelays();
    if (!readRelays.length) throw new Error('No chat relays enabled for reading.');
    const valid = cleanFilters(filters);
    const results = await Promise.all(
      valid.map((filter) => new Promise<NostrEvent[]>((resolve, reject) => {
        const events: NostrEvent[] = [];
        const id = generateSubscriptionId();
        const abort = new AbortController();
        let settled = false;
        const params: SubscribeManyParams = {
          abort: abort.signal,
          onauth: this.signAuth,
          onevent: (event) => events.push(event as NostrEvent),
          onclose: (reasons) => {
            if (settled) return;
            settled = true;
            abort.abort();
            this.subscriptions.delete(id);
            // The pool closes normally after EOSE. A rejected REQ must not be
            // presented as an empty, successfully synchronized inbox.
            if (!events.length && reasons.every(({ reason }) => reason !== 'closed automatically on eose')) {
              reject(new RelayPublishError(
                reasons.map(({ url, reason }) => ({ relay: url, reason })),
              ));
            } else resolve(events);
          },
        };
        const sub = this.pool.subscribeEose(readRelays, filter, params);
        this.subscriptions.set(id, { close: () => { abort.abort(); sub.close(); } });
      })),
    );
    return results.flat() as NostrEvent[];
  }

  /**
   * Subscribe to live events for the given filters. Returns a subscription id.
   * Each relay gets its own subscription, so one relay closing it is seen on
   * its own (the pool reports a close only once every relay has closed).
   */
  subscribe(filters: NostrFilter[], onEvent?: (event: NostrEvent) => void): string {
    const subId = generateSubscriptionId();
    const valid = cleanFilters(filters);
    if (valid.length === 0) {
      return subId;
    }

    let closed = false;
    const subs = new Map<string, { abort: AbortController, sub: { close(): void } }>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const open = (url: string, retries: number) => {
      const openedAt = Date.now();
      // The pool closes the subscription it re-sends after AUTH only through
      // this signal, and each subscription replaces the signal's one handler.
      const abort = new AbortController();
      // subscribeMany takes ONE filter in nostr-tools 2.x. subscribeMap groups
      // these entries into a valid REQ with multiple filter objects per relay.
      const sub = this.pool.subscribeMap(valid.map((filter) => ({ url, filter })), {
        abort: abort.signal,
        onauth: this.signAuth,
        onevent: (event: unknown) => {
          const nostrEvent = event as NostrEvent;
          this.emit('event', nostrEvent);
          onEvent?.(nostrEvent);
        },
        oneose: () => {
          this.emit('eose', subId);
        },
        onclose: ([{ reason }]) => {
          if (closed) return;
          if (!shouldReopen(reason, retries > 0)) {
            this.emit('error', new Error(reason));
            return;
          }
          // One that lived long starts over.
          const retry = Date.now() - openedAt < Timing.RESUBSCRIBE_MAX_DELAY_MS ? retries : 0;
          const timer = setTimeout(() => {
            timers.delete(timer);
            // Not on a relay the settings have since dropped or stopped reading.
            if (this.readsFrom(url)) open(url, retry + 1);
          }, Math.min(Timing.RESUBSCRIBE_DELAY_MS * 2 ** retry, Timing.RESUBSCRIBE_MAX_DELAY_MS));
          timers.add(timer);
        },
      });
      subs.set(url, { abort, sub });
    };
    this.getReadRelays().forEach((url) => open(url, 0));

    this.subscriptions.set(subId, {
      close: () => {
        closed = true;
        timers.forEach(clearTimeout);
        subs.forEach(({ abort, sub }) => {
          abort.abort();
          sub.close();
        });
      },
    });
    return subId;
  }

  unsubscribe(subId: string): void {
    const sub = this.subscriptions.get(subId);
    if (sub) {
      sub.close();
      this.subscriptions.delete(subId);
    }
  }

  /**
   * Sign (via the revocable identity) and publish an event. Returns its id.
   * A relay that answers `auth-required:` gets a NIP-42 AUTH signed by the same
   * identity and then the event once more (the pool's own retry). When no relay
   * accepts, rejects with a {@link RelayPublishError} naming each relay's reason.
   */
  async publishEvent(eventTemplate: EventTemplate): Promise<string> {
    const writeRelays = this.getWriteRelays();
    const event = await this.identity.signEvent(eventTemplate);
    await firstResolved(
      writeRelays,
      this.pool.publish(writeRelays, event as unknown as VerifiedEvent, { onauth: this.signAuth }),
    );
    return event.id;
  }

  /** Close all subscriptions and relay connections. */
  destroy(): void {
    this.subscriptions.forEach((sub) => sub.close());
    this.subscriptions.clear();
    // Every relay the pool opened, including ones removed from settings since.
    this.pool.destroy();
    this.eventHandlers.clear();
  }
}
