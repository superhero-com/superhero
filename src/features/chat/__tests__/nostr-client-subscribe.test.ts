import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { SubscribeManyParams } from 'nostr-tools/pool';

import { NostrClient } from '../nostr/nostr-client';
import type { NostrIdentityProvider } from '../identity/nostr-identity';

type Request = { url: string, filter: object };

const pool = vi.hoisted(() => ({
  subscribeMap: vi.fn<(requests: Request[], params: SubscribeManyParams) => { close(): void }>(),
}));

vi.mock('nostr-tools/pool', () => ({
  SimplePool: class {
    subscribeMap = pool.subscribeMap;

    destroy = vi.fn();
  },
}));

const RELAY_A = 'wss://relay.superhero.chat';
const RELAY_B = 'wss://relay.two.example';
const FILTER = { kinds: [4], '#p': ['a'.repeat(64)] };

function subscribe() {
  const client = new NostrClient({} as NostrIdentityProvider, {
    [RELAY_A]: { read: true, write: true },
    [RELAY_B]: { read: true, write: true },
  });
  const errors: string[] = [];
  client.on('error', (error) => errors.push(error.message));
  const received: unknown[] = [];
  const subId = client.subscribe([FILTER], (event) => received.push(event));
  return {
    client, subId, errors, received,
  };
}

/** Every subscription opened so far, oldest first. */
const opened = () => pool.subscribeMap.mock.calls.map(([requests, params]) => ({
  urls: requests.map(({ url }) => url),
  filters: requests.map(({ filter }) => filter),
  close: (reason: string) => params.onclose?.([{ url: requests[0].url, reason }]),
  params,
}));
const openedOn = (url: string) => opened().filter(({ urls }) => urls[0] === url);

describe('NostrClient.subscribe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pool.subscribeMap.mockReset();
    pool.subscribeMap.mockImplementation(() => ({ close: vi.fn() }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reopens only the relay whose socket closed, after about a second', () => {
    const { received } = subscribe();
    expect(opened().map(({ urls }) => urls)).toEqual([[RELAY_A], [RELAY_B]]);

    openedOn(RELAY_A)[0].close('relay connection closed');
    vi.advanceTimersByTime(999);
    expect(opened()).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(openedOn(RELAY_A)).toHaveLength(2);
    expect(openedOn(RELAY_B)).toHaveLength(1);
    expect(openedOn(RELAY_A)[1].filters).toEqual([FILTER]);

    const event = { id: 'e1' };
    openedOn(RELAY_A)[1].params.onevent?.(event as never);
    expect(received).toEqual([event]);
  });

  it('backs off while reopened ones keep closing, and starts over after a long-lived one', () => {
    subscribe();
    const reopenAfter = (ms: number) => {
      const before = openedOn(RELAY_A).length;
      openedOn(RELAY_A)[before - 1].close('relay connection closed');
      vi.advanceTimersByTime(ms - 1);
      expect(openedOn(RELAY_A)).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(openedOn(RELAY_A)).toHaveLength(before + 1);
    };
    reopenAfter(1000);
    reopenAfter(2000);
    reopenAfter(4000);

    vi.advanceTimersByTime(30_000);
    reopenAfter(1000);
  });

  it('does not reopen once unsubscribed or destroyed', () => {
    const { client, subId, errors } = subscribe();
    openedOn(RELAY_A)[0].close('relay connection closed');
    client.unsubscribe(subId);
    // One signal each, for the reason given where subscribe() creates it.
    expect(new Set(opened().map(({ params }) => params.abort)).size).toBe(2);
    opened().forEach(({ params }) => expect(params.abort?.aborted).toBe(true));
    // The pool reports the close it was asked for.
    openedOn(RELAY_B)[0].close('closed by caller');
    vi.advanceTimersByTime(60_000);
    expect(opened()).toHaveLength(2);
    expect(errors).toEqual([]);

    const second = subscribe();
    openedOn(RELAY_A)[1].close('relay connection closed');
    second.client.destroy();
    vi.advanceTimersByTime(60_000);
    expect(opened()).toHaveLength(4);
  });

  it.each([
    ['a refused request', 'restricted: not a member'],
    ['a refused AUTH', 'auth was required and attempted, but failed with: Error: restricted: invalid authentication'],
    ['auth-required after AUTH', 'auth-required: private events are served only to their recipient'],
  ])('reports %s as an error and does not reopen', (_, reason) => {
    const { errors } = subscribe();
    openedOn(RELAY_A)[0].close(reason);
    vi.advanceTimersByTime(60_000);
    expect(errors).toEqual([reason]);
    expect(opened()).toHaveLength(2);
  });

  it('reopens after the pool loses an open socket or an AUTH times out', () => {
    const { errors } = subscribe();
    openedOn(RELAY_A)[0].close('relay connection failed');
    openedOn(RELAY_B)[0].close('auth was required and attempted, but failed with: Error: auth timed out');
    vi.advanceTimersByTime(1000);
    expect(openedOn(RELAY_A)).toHaveLength(2);
    expect(openedOn(RELAY_B)).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('reopens when the socket drops while AUTH waits for an answer', () => {
    const { errors } = subscribe();
    openedOn(RELAY_A)[0].close('auth was required and attempted, but failed with: Error: relay connection failed');
    vi.advanceTimersByTime(1000);
    expect(openedOn(RELAY_A)).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('reopens only on relays the settings still read from', () => {
    const { client } = subscribe();
    openedOn(RELAY_A)[0].close('relay connection closed');
    openedOn(RELAY_B)[0].close('relay connection closed');
    // A no longer reads; B is the same relay, spelled with a trailing slash.
    client.updateRelays({
      [RELAY_A]: { read: false, write: true },
      [`${RELAY_B}/`]: { read: true, write: true },
    });
    vi.advanceTimersByTime(60_000);
    expect(openedOn(RELAY_A)).toHaveLength(1);
    expect(openedOn(RELAY_B)).toHaveLength(2);
  });

  it('keeps reopening while a reopen cannot connect, but not a relay it never reached', () => {
    const { errors } = subscribe();
    openedOn(RELAY_A)[0].close('relay connection closed');
    vi.advanceTimersByTime(1000);
    openedOn(RELAY_A)[1].close('connection failed');
    vi.advanceTimersByTime(2000);
    expect(openedOn(RELAY_A)).toHaveLength(3);

    openedOn(RELAY_B)[0].close('connection failed');
    vi.advanceTimersByTime(60_000);
    expect(openedOn(RELAY_B)).toHaveLength(1);
    expect(errors).toEqual(['connection failed']);
  });
});
