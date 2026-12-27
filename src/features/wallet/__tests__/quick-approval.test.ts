// @vitest-environment node
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { buildTx, Tag } from '@aeternity/aepp-sdk';
import {
  bindQuickWallet, prepareQuickApproval, stopQuickApprovals,
} from '../quick-approval';
import {
  decimalAe, QUICK_MS, type QuickAction, type QuickRequest,
} from '../quick-budget';
import { quickCost } from '../quick-policy';
import { manifestForFirstAccount } from '../manifest-store';
import type { VaultRecord } from '../vault-record';

const address = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';
const recipient = 'ak_11111111111111111111111111111111273Yts';
const amount = '10000000000000000';
const networkId = 'ae_mainnet';
const action: QuickAction = {
  tx: buildTx({
    tag: Tag.SpendTx, senderId: address, recipientId: recipient, nonce: 1, amount,
  }),
  intent: { kind: 'send', recipient, amount },
};
const cost = quickCost(action.tx, action.intent, address, networkId)!;
const check = {
  address, networkId, index: 0, record: { v: 1 } as VaultRecord,
};
const credentials = { factorId: 'test', kek: {} as CryptoKey };
const prepare = () => prepareQuickApproval(check, action);

describe('quick approval lifecycle', () => {
  const started = vi.fn();
  const constructed = vi.fn();
  const terminate = vi.fn();
  const onUnavailable = vi.fn();
  const isCurrent = vi.fn(() => true);
  let dispose: () => void;
  let prefs: string | null;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', { visibilityState: 'visible' });
    prefs = JSON.stringify({ enabled: true, limit: '1' });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => {
        if (key === 'wallet.inlineManifest') return JSON.stringify(manifestForFirstAccount(address));
        return key === `wallet.quickApprovals.${address}` ? prefs : null;
      },
    });
    vi.stubGlobal('Worker', class {
      constructor() { constructed(); }

      terminate = terminate;

      started = started;

      postMessage = (request: QuickRequest, [port]: MessagePort[]) => {
        if (request.kind === 'open') {
          this.started();
          port.postMessage({ kind: 'ready', remaining: request.grant.limit - cost });
        } else port.postMessage({ kind: 'signed', remaining: 1n, signed: 'tx_mock' });
      };
    });
    dispose = bindQuickWallet({
      address, networkId, isCurrent, onUnavailable,
    });
  });

  afterEach(() => {
    dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function activate() {
    const offer = await prepare();
    if (offer?.kind !== 'offer') throw new Error('Expected offer');
    await offer.start(credentials);
  }

  it('requires opt-in, wallet and network match, and an unexpired explicit grant', async () => {
    await expect(prepare()).resolves.toMatchObject({ kind: 'offer', limit: '1' });
    expect(started).not.toHaveBeenCalled();
    await expect(prepareQuickApproval({ ...check, networkId: 'ae_uat' }, action)).resolves.toBeNull();
    await expect(prepareQuickApproval({ ...check, index: 1 }, action)).resolves.toBeNull();
    isCurrent.mockReturnValueOnce(false);
    await expect(prepare()).resolves.toBeNull();
    prefs = JSON.stringify({ enabled: true, limit: decimalAe(cost) });
    await expect(prepare()).resolves.toBeNull();
    prefs = JSON.stringify({ enabled: false, limit: '1' });
    await expect(prepare()).resolves.toBeNull();
    prefs = null;
    await expect(prepare()).resolves.toBeNull();
    prefs = 'bad json';
    await expect(prepare()).resolves.toBeNull();
  });

  it('cannot start a session with a stale consent dialog', async () => {
    const offer = await prepare();
    if (offer?.kind !== 'offer') throw new Error('Expected offer');
    stopQuickApprovals();
    await offer.start(credentials);
    expect(started).not.toHaveBeenCalled();
  });

  it('terminates the signing worker after 15 minutes without extending on use', async () => {
    vi.useFakeTimers();
    await activate();
    vi.advanceTimersByTime(QUICK_MS - 1);
    await expect(prepare()).resolves.toMatchObject({ kind: 'signed' });
    vi.advanceTimersByTime(1);
    expect(terminate).toHaveBeenCalledOnce();
    await expect(prepare()).resolves.toMatchObject({ kind: 'offer' });
  });

  it.each(['pagehide', 'storage', 'unbind', 'stop', 'vault'])('revokes on %s', async (reason) => {
    await activate();
    if (reason === 'unbind') dispose();
    if (reason === 'stop') stopQuickApprovals();
    if (reason === 'pagehide') window.dispatchEvent(new Event('pagehide'));
    if (reason === 'storage') {
      window.dispatchEvent(Object.assign(new Event('storage'), { key: 'account:activeAccount' }));
    }
    if (reason === 'vault') {
      const record = { ...check.record, createdAt: Date.now() };
      await expect(prepareQuickApproval({ ...check, record }, action)).resolves.toBeNull();
    }
    expect(terminate).toHaveBeenCalledOnce();
    expect((await prepare())?.kind).not.toBe('signed');
  });

  it('fails closed if this device cannot start the worker', async () => {
    constructed.mockImplementationOnce(() => { throw new Error('unavailable'); });
    await activate();
    expect(onUnavailable).toHaveBeenCalledOnce();
    await expect(prepare()).resolves.toMatchObject({ kind: 'offer' });
  });
});
