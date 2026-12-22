import { Buffer } from 'node:buffer';
import {
  AccountMemory, buildTx, type Encoded, Tag,
} from '@aeternity/aepp-sdk';
import { act, render } from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { useContext } from 'react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import ModalProvider from '@/components/ModalProvider';
import { AeSdkContext, AeSdkProvider } from '@/context/AeSdkProvider';
import { AccountChangedError } from '@/utils/pinSigner';

/** The extension signs over its RPC connection. Only that connection and the node are faked. */
vi.mock('@/libs/WebSocketClient', () => ({
  default: { connect: vi.fn(), disconnect: vi.fn() },
}));
vi.mock('@/features/wallet/components/WalletSignPrompt', () => ({ default: () => null }));
vi.mock('@aeternity/aepp-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aeternity/aepp-sdk')>();
  class OfflineAepp extends actual.AeSdkAepp {
    // eslint-disable-next-line class-methods-use-this
    getCurrentGeneration = () => new Promise<never>(() => {});
  }
  return { ...actual, AeSdkAepp: OfflineAepp };
});

let first: AccountMemory;
let second: AccountMemory;
const spendFrom = (senderId: Encoded.AccountAddress) => buildTx({
  tag: Tag.SpendTx, senderId, recipientId: second.address, amount: 1, nonce: 1, ttl: 0, fee: 2e13,
});

let appSdk: NonNullable<React.ContextType<typeof AeSdkContext>>;
const CaptureSdk = () => {
  appSdk = useContext(AeSdkContext)!;
  return null;
};

/** Connects an extension that answers signing requests with `request`. */
const connectExtension = async (request: ReturnType<typeof vi.fn>) => {
  render(
    <JotaiProvider store={createStore()}>
      <AeSdkProvider>
        <CaptureSdk />
        <ModalProvider registry={{}} />
      </AeSdkProvider>
    </JotaiProvider>,
  );
  await act(async () => { await appSdk.initSdk(); });
  Object.assign(appSdk.aeSdk, {
    rpcClient: { request },
    _accounts: { current: { [first.address]: {} }, connected: {} },
  });
};

describe('AeSdkProvider with an extension', () => {
  const request = vi.fn();
  const networkId = 'ae_uat';

  beforeEach(async () => {
    // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    first = AccountMemory.generate();
    second = AccountMemory.generate();
    await connectExtension(request);
  });

  it.each([
    ['returns a transaction signed by the account it was built for', true],
    ['refuses a transaction the extension signed as another account', false],
  ])('%s', async (_name, accepted) => {
    const signedBy = accepted ? first : second;
    const signedTransaction = await signedBy
      .signTransaction(spendFrom(signedBy.address), { networkId });
    request.mockResolvedValue({ signedTransaction });

    // As contracts and `spend` sign.
    const signing = appSdk.aeSdk.getContext().onAccount
      .signTransaction(spendFrom(first.address), { networkId });

    if (accepted) await expect(signing).resolves.toBe(signedTransaction);
    else await expect(signing).rejects.toThrow(AccountChangedError);
  });
});
