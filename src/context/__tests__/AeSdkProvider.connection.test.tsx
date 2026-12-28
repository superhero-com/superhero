import { Buffer } from 'node:buffer';
import {
  buildTx, encode, Encoding, Tag,
} from '@aeternity/aepp-sdk';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import type { ReactNode } from 'react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createExtensionWallet, signWith } from '@/__tests__/helpers/extensionWallet';
import ModalProvider from '@/components/ModalProvider';
import { AeSdkProvider } from '@/context/AeSdkProvider';
import { useAeSdk } from '@/hooks/useAeSdk';
import { AccountChangedError, pinSigner } from '@/utils/pinSigner';

/** An action of two signatures, over the SDK's own connection to an extension. */
vi.mock('@/libs/WebSocketClient', () => ({
  default: { connect: vi.fn(), disconnect: vi.fn() },
}));
vi.mock('@/features/wallet/components/WalletSignPrompt', () => ({ default: () => null }));
vi.mock('@aeternity/aepp-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aeternity/aepp-sdk')>();
  class OfflineAepp extends actual.AeSdkAepp {
    // eslint-disable-next-line class-methods-use-this
    getCurrentGeneration = () => Promise.reject(new Error('offline'));
  }
  return { ...actual, AeSdkAepp: OfflineAepp };
});

const ACCOUNT = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);
const OTHER = encode(new Uint8Array(32).fill(2), Encoding.AccountAddress);

let app: { current: ReturnType<typeof useAeSdk> };
let extension: ReturnType<typeof createExtensionWallet>;

const connect = (address: string) => act(async () => {
  await extension.connect(app.current.aeSdk, address);
  await app.current.scanForAccounts();
});
const disconnect = () => act(async () => extension.disconnect());

beforeEach(async () => {
  // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  extension = createExtensionWallet();
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <JotaiProvider store={store}>
      <AeSdkProvider>
        <ModalProvider registry={{}} />
        {children}
      </AeSdkProvider>
    </JotaiProvider>
  );
  app = renderHook(() => useAeSdk(), { wrapper }).result;
  await act(async () => { await app.current.initSdk(); });
  await connect(ACCOUNT);
});

it('pauses height polling in a hidden tab and recovers when it becomes visible', async () => {
  const { aeSdk } = app.current;
  const poll = vi.spyOn(aeSdk, 'getCurrentGeneration').mockResolvedValue({
    keyBlock: { height: 123 },
  } as Awaited<ReturnType<typeof aeSdk.getCurrentGeneration>>);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  vi.useFakeTimers();
  try {
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(poll).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(poll).toHaveBeenCalledTimes(1);
    expect(app.current.currentBlockHeight).toBe(123);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(poll).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

const reconnect = async (address: string) => { await disconnect(); await connect(address); };
const switchToOther = () => act(async () => extension.switchTo(OTHER));

describe.each([
  ['a name claim, which finishes as the account that started it', undefined, () => (
    pinSigner(app.current.aeSdk, ACCOUNT)
  )],
  ['a swap, which stops when the account changes', AccountChangedError, () => (
    pinSigner(app.current.aeSdk, ACCOUNT, app.current.isActiveAccount)
  )],
])('%s', (_action, afterSwitch, pin) => {
  it.each([
    ['the session closed', disconnect, 'You are not connected to Wallet'],
    ['the same account reconnected', () => reconnect(ACCOUNT), undefined],
    ['the extension switched accounts', switchToOther, afterSwitch],
    ['another account reconnected', () => reconnect(OTHER), afterSwitch],
  ])('gets an answer to its next request after %s', async (_event, happen, error) => {
    const tx = buildTx({
      tag: Tag.SpendTx, senderId: ACCOUNT, recipientId: OTHER, amount: 1, nonce: 1, fee: 2e13,
    });
    const signer = pin();
    await signWith(signer, tx);

    await happen();
    const signing = signWith(signer, tx);

    if (error) await expect(signing).rejects.toThrow(error);
    else await expect(signing).resolves.toBe(tx);
    expect(extension.prompts).toEqual(error ? [ACCOUNT] : [ACCOUNT, ACCOUNT]);
  });
});
