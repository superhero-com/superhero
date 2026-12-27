// @vitest-environment node
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { buildTx, Tag } from '@aeternity/aepp-sdk';
import { Encoder } from '@aeternity/aepp-calldata';
import { createVault } from '../vault-record';
import { kekFromPassphrase } from '../factors';
import { deriveSigner } from '../derivation';
import { quickCost } from '../quick-policy';
import {
  decimalAe, parseQuickLimit, QUICK_MS, type QuickGrant,
} from '../quick-budget';
import { openQuickSession } from '../quick-session';
import LIKES from '../../social/utils/TimelineLikes.aci.json';

const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
const account = deriveSigner(phrase, 0);
const { address } = account;
const networkId = 'ae_mainnet';
const action = (nonce: number) => {
  const intent = { kind: 'like', postId: '13161_v3' } as const;
  const tx = buildTx({
    tag: Tag.ContractCallTx,
    callerId: address,
    contractId: 'ct_SvvMLP9zU9bCcwjWAG1JnwnzePDbC33fba21hVAQfv5yzy8QF',
    nonce,
    ttl: 100,
    gasLimit: 5000,
    gasPrice: '1000000000',
    callData: new Encoder(LIKES).encode('TimelineLikes', 'like', [intent.postId]),
  });
  return { tx, intent };
};
const first = action(1);
const cost = quickCost(first.tx, first.intent, address, networkId)!;

describe('quick authorization', () => {
  let grant: QuickGrant;
  beforeEach(async () => {
    const kdf = {
      alg: 'argon2id', salt: btoa('test wallet salt'), m: 256, t: 1, p: 1,
    } as const;
    const kek = await kekFromPassphrase('test', kdf);
    const record = await createVault(phrase, {
      id: 'test', type: 'passphrase', label: 'Test', createdAt: 0, kek, kdf,
    }, 1);
    grant = {
      address,
      networkId,
      record,
      factorId: 'test',
      index: 0,
      kek,
      expiresAt: Date.now() + QUICK_MS,
      limit: 2n * cost,
    };
  });

  afterEach(() => vi.useRealTimers());

  it('rejects a fee-only like at or above the exact threshold, including maximum gas', async () => {
    expect(cost).toBeGreaterThan(0n);
    await expect(openQuickSession({ ...grant, limit: cost }, first)).rejects.toThrow();
    await expect(openQuickSession({ ...grant, limit: cost - 1n }, first)).rejects.toThrow();
    await expect(openQuickSession({ ...grant, limit: cost + 1n }, first))
      .resolves.toMatchObject({ remaining: 1n });
  });

  it('reserves the first action and charges concurrent requests before signing', async () => {
    const session = await openQuickSession(grant, first);
    expect(session.remaining).toBe(cost);
    const second = action(2);
    const [a, b] = await Promise.all([session.sign(second), session.sign(action(3))]);
    expect(a).toEqual({
      kind: 'signed', signed: await account.signTransaction(second.tx, { networkId }), remaining: 0n,
    });
    expect(b.kind).toBe('review');
    expect((await session.sign(action(4))).kind).toBe('review');
  });

  it('refuses account mismatches, overlong grants and invalid actions', async () => {
    await expect(openQuickSession({ ...grant, index: 1 }, first)).rejects.toThrow();
    await expect(openQuickSession({ ...grant, expiresAt: Date.now() + QUICK_MS * 2 }, first))
      .rejects.toThrow();
    const session = await openQuickSession(grant, first);
    const changed = { ...first, intent: { ...first.intent, postId: '22_v3' } };
    expect((await session.sign(changed)).kind).toBe('review');
    expect((await session.sign(action(2))).kind).toBe('signed');
  });

  it('cannot renew by signing or by rolling the clock back', async () => {
    vi.useFakeTimers();
    const session = await openQuickSession(grant, first);
    vi.setSystemTime(grant.expiresAt);
    expect((await session.sign(action(2))).kind).toBe('closed');
    vi.setSystemTime(grant.expiresAt - QUICK_MS * 2);
    expect((await session.sign(action(2))).kind).toBe('closed');
  });
});

it('parses plain decimal limits to exact aettos', () => {
  expect(parseQuickLimit('1')).toBe(10n ** 18n);
  expect(parseQuickLimit('.000000000000000001')).toBe(1n);
  expect(decimalAe(parseQuickLimit('001.00120000')!)).toBe('1.0012');
  expect(decimalAe(parseQuickLimit('123456789012345678.999999999999999999')!))
    .toBe('123456789012345678.999999999999999999');
  ['', '0', '-1', '+1', '0.0', '1.0000000000000000001', '1e3', 'NaN', '1 AE'].forEach((input) => {
    expect(parseQuickLimit(input)).toBeNull();
  });
});
