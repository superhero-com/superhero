// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { Outbox, type Queued } from '../outbox';
import {
  type Outgoing, sealMessage, wrapSealed, wrapSettings,
} from '../protocol';
import { NOW } from '../protocol/__tests__/fixtures';
import { checkSize, SettingsTooLarge } from '../settings';
import {
  ALICE, BOB, memoryStore, open,
} from './helpers';

const settings = {
  v: 1,
  seq: NOW * 1000,
  enabled: false,
  default_level: 'city' as const,
  levels: {},
};

async function queue(message: Outgoing): Promise<Queued> {
  const sealed = await sealMessage(message, ALICE.keys.identity, NOW);
  const wrap = wrapSealed(sealed, NOW);
  return { ...sealed, wrap, card: message.type === 'card' ? message.card : undefined };
}

describe('Nearby outbox storage', () => {
  it('accepts the largest settings that fit both encryption layers, Off included', async () => {
    const levels: Record<string, 'neighborhood'> = {};
    let accepted = settings;
    for (let i = 1; i < 1000; i++) {
      const address = `ak_${i.toString(2).replace(/0/g, 'B').padStart(50, 'A')}`;
      levels[address] = 'neighborhood';
      if (i < 480) continue;
      try {
        checkSize({ ...settings, levels, enabled: true }, ALICE.keys.pubkey, settings.seq);
        accepted = { ...settings, levels: { ...levels } };
      } catch (error) {
        expect(error).toBeInstanceOf(SettingsTooLarge);
        break;
      }
    }
    const wrap = await wrapSettings(accepted, ALICE.keys.identity, NOW);
    expect(await open(wrap, ALICE.keys, NOW)).toEqual({ type: 'settings', settings: accepted });
    // One level more, and the seal outgrows NIP-44's 65,535 bytes. nostr-tools
    // would wrap it in its extended format, which clients on older versions can't open.
    const over = await sealMessage(
      { type: 'settings', settings: { ...settings, levels } },
      ALICE.keys.identity,
      NOW,
    );
    expect(JSON.stringify(over.seal).length).toBeGreaterThan(65_535);
  });

  it('restarts an interrupted migration without changing seqs, recipients or expiry', async () => {
    const store = memoryStore();
    const copy = await queue({ type: 'settings', settings });
    const off = await queue({
      type: 'card',
      recipient: BOB.keys.pubkey,
      card: {
        v: 1, level: 'off', valid_until: NOW + 3600, seq: NOW * 1000,
      },
    });
    const old = JSON.stringify([copy, off]);
    store.data.set('queue', old);
    const first = new Outbox(
      {
        ...store,
        async setItem(key, value) {
          if (key.endsWith(':withdrawals')) throw new Error('interrupted');
          await store.setItem(key, value);
        },
      },
      'queue',
      ALICE.keys.pubkey,
      () => undefined,
    );
    await expect(first.save(await first.load())).rejects.toThrow('interrupted');
    expect(store.data.get('queue')).toEqual(old);
    const next = new Outbox(store, 'queue', ALICE.keys.pubkey, () => undefined);
    const entries = await next.load();
    expect(entries).toEqual(JSON.parse(old));
    await next.save(entries);
    expect(store.data.get('queue')).toBe('[]');
    expect(await next.load()).toEqual(entries);
  });

  it('keeps the previous pages readable if the new index cannot be written', async () => {
    const store = memoryStore();
    const template = await queue({
      type: 'card',
      recipient: BOB.keys.pubkey,
      card: {
        v: 1, level: 'country', country: 'DE', valid_until: NOW + 3600, seq: NOW * 1000,
      },
    });
    const entries = Array.from({ length: 160 }, (_, i) => {
      const recipient = String(i).padStart(64, '0');
      const tags = template.wrap.tags.map((t) => (t[0] === 'p' ? ['p', recipient] : t));
      return { ...template, recipient, wrap: { ...template.wrap, tags } };
    });
    let interrupt = false;
    const outbox = new Outbox(
      {
        ...store,
        async setItem(key, value) {
          if (key === 'queue' && interrupt) throw new Error('interrupted');
          expect(value.length).toBeLessThanOrEqual(256 * 1024);
          await store.setItem(key, value);
        },
      },
      'queue',
      ALICE.keys.pubkey,
      () => undefined,
    );
    await outbox.load();
    await outbox.save(entries);
    interrupt = true;
    await expect(outbox.save(entries.slice(1))).rejects.toThrow('interrupted');
    expect((await outbox.load()).map((e) => e.recipient)).toEqual(entries.map((e) => e.recipient));
  });
});
