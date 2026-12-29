import { Buffer } from 'node:buffer';
import {
  AccountMemory, buildTx, decode, encode, type Encoded, Encoding, hash, Tag, verifyMessageSignature,
} from '@aeternity/aepp-sdk';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { useContext } from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import ModalProvider from '@/components/ModalProvider';
import { AeSdkContext, AeSdkProvider } from '@/context/AeSdkProvider';
import { useProfile } from '@/hooks/useProfile';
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

let store: ReturnType<typeof createStore>;
let appSdk: NonNullable<React.ContextType<typeof AeSdkContext>>;
const CaptureSdk = () => {
  appSdk = useContext(AeSdkContext)!;
  return null;
};

/** Opens the first account's profile with an extension that answers signing with `request`. */
const connectExtension = async (request: ReturnType<typeof vi.fn>) => {
  store = createStore();
  store.set(activeAccountAtom, first.address);
  const { result } = renderHook(() => useProfile(first.address), {
    wrapper: ({ children }) => (
      <JotaiProvider store={store}>
        <MemoryRouter>
          <AeSdkProvider>
            <CaptureSdk />
            <ModalProvider registry={{}} />
            {children}
          </AeSdkProvider>
        </MemoryRouter>
      </JotaiProvider>
    ),
  });
  await act(async () => { await appSdk.initSdk(); });
  Object.assign(appSdk.aeSdk, {
    rpcClient: { request },
    _accounts: { current: { [first.address]: {} }, connected: {} },
  });
  return result;
};

const switchExtensionTo = ({ address }: AccountMemory) => act(() => {
  const accounts = { current: { [address]: {} }, connected: {} };
  // eslint-disable-next-line no-underscore-dangle
  appSdk.aeSdk._accounts = accounts;
  appSdk.aeSdk.onAddressChange(accounts);
});

describe('AeSdkProvider with an extension', () => {
  const request = vi.fn();
  const networkId = 'ae_uat';
  const api = vi.fn();
  let profile: Awaited<ReturnType<typeof connectExtension>>;

  beforeEach(async () => {
    // The SDK checks Node buffers against Uint8Array, which jsdom supplies from another realm.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    first = AccountMemory.generate();
    second = AccountMemory.generate();
    vi.stubGlobal('fetch', api);
    profile = await connectExtension(request);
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

  describe('signing a message', () => {
    const MESSAGE = 'Mute this room';
    const signWith = (account: AccountMemory) => async () => ({
      signature: Buffer.from(await account.signMessage(MESSAGE)).toString('hex'),
    });

    beforeEach(() => {
      vi.spyOn(window, 'open').mockReturnValue(null);
    });

    it('asks the extension to sign as the named account', async () => {
      request.mockImplementation(signWith(first));

      await expect(appSdk.signMessage(MESSAGE, first.address))
        .resolves.toBe((await signWith(first)()).signature);
      expect(request).toHaveBeenCalledExactlyOnceWith('message.sign', {
        onAccount: first.address, message: MESSAGE,
      });
    });

    it('refuses the signature of another account', async () => {
      request.mockImplementation(signWith(second));

      await expect(appSdk.signMessage(MESSAGE, first.address))
        .rejects.toThrow(AccountChangedError);
    });

    it('passes on that the user declined, and does not ask again through a link', async () => {
      request.mockRejectedValue(new Error('Operation rejected by user'));

      await expect(appSdk.signMessage(MESSAGE, first.address))
        .rejects.toThrow('Operation rejected by user');
      expect(window.open).not.toHaveBeenCalled();
    });

    it('opens no link while the extension has shared no account', async () => {
      // eslint-disable-next-line no-underscore-dangle
      appSdk.aeSdk._accounts = undefined;

      await expect(appSdk.signMessage(MESSAGE, first.address))
        .rejects.toThrow('Your wallet is not connected');
      expect(request).not.toHaveBeenCalled();
      expect(window.open).not.toHaveBeenCalled();
    });

    it('asks through a link when the extension no longer knows the app', async () => {
      request.mockRejectedValue(new Error('You are not connected to the wallet'));

      act(() => { appSdk.signMessage(MESSAGE, first.address).catch(() => {}); });

      await vi.waitFor(() => expect(window.open).toHaveBeenCalledOnce());
      expect(String(vi.mocked(window.open).mock.calls[0][0])).toContain('/sign-message');
    });

    it.each([
      ['the extension', () => {
        // eslint-disable-next-line no-underscore-dangle
        appSdk.aeSdk._accounts = { current: { [second.address]: {} }, connected: {} };
      }],
      ['the app', () => { act(() => store.set(activeAccountAtom, second.address)); }],
    ])('asks nobody once %s is on another account', async (_where, moveOn) => {
      moveOn();

      await expect(appSdk.signMessage(MESSAGE, first.address)).rejects.toThrow(AccountChangedError);
      expect(request).not.toHaveBeenCalled();
      expect(window.open).not.toHaveBeenCalled();
    });
  });

  describe('signing a post for later', () => {
    const post = { content: 'Hello', media: ['one'] };
    const digest = hash('Helloone');
    /** Signs the raw bytes it is given, as the extension does. */
    const signWith = (account: AccountMemory) => async (
      _method: string,
      { data }: { data: string },
    ) => ({
      signature: encode(
        await account.unsafeSign(decode(data as Encoded.Bytearray)),
        Encoding.Signature,
      ),
    });

    it('gets a signature the contract accepts', async () => {
      request.mockImplementation(signWith(first));
      const signature = await appSdk.signPost(post, first.address);
      expect(verifyMessageSignature(
        digest as unknown as string,
        Buffer.from(signature, 'hex'),
        first.address,
      )).toBe(true);
      expect(request).toHaveBeenCalledOnce();
    });

    it('refuses the signature of another account', async () => {
      request.mockImplementation(signWith(second));
      await expect(appSdk.signPost(post, first.address)).rejects.toThrow();
    });

    it('passes on that the user declined', async () => {
      request.mockRejectedValue(new Error('Operation rejected by user'));
      await expect(appSdk.signPost(post, first.address)).rejects.toThrow('Operation rejected by user');
    });
  });

  describe('editing a profile after the extension moved to another account', () => {
    it('stays on that account when the profile is saved', async () => {
      switchExtensionTo(second);

      await act(() => expect(profile.current.setProfile({ fullname: 'Hero', bio: '', avatarurl: '' }))
        .rejects.toThrow(AccountChangedError));

      expect(store.get(activeAccountAtom)).toBe(second.address);
      expect(request).not.toHaveBeenCalled();
      expect(api).not.toHaveBeenCalled();
    });

    it('links the bio, then neither signs nor switches back for the website', async () => {
      request.mockImplementation(async (_method, { message }) => ({
        signature: Buffer.from(await first.signMessage(message)).toString('hex'),
      }));
      api.mockResolvedValueOnce(Response.json({ value: 'gm', nonce: 1, verification_token: 'token' }))
        .mockResolvedValueOnce(Response.json({ txHash: 'th_bio' }));
      // The edit form makes both calls from the render it was submitted in.
      const { linkBio, linkSite } = profile.current;
      await act(() => expect(linkBio({ bio: 'gm' })).resolves.toBe('th_bio'));
      switchExtensionTo(second);

      await act(() => expect(linkSite({ site: 'hero.example' }))
        .rejects.toThrow(AccountChangedError));

      expect(store.get(activeAccountAtom)).toBe(second.address);
      expect(request).toHaveBeenCalledTimes(1);
      expect(api).toHaveBeenCalledTimes(2);
    });
  });
});
