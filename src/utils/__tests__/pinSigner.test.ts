// @vitest-environment node
import {
  AccountMemory, AeSdk, AeSdkAepp, Node,
} from '@aeternity/aepp-sdk';
import {
  afterEach, describe, expect, it,
} from 'vitest';
import i18n, { changeLanguage, SUPPORTED_LANGUAGES } from '@/i18n';
import { AccountChangedError, pinSigner } from '../pinSigner';

const first = AccountMemory.generate();
const second = AccountMemory.generate();
const nodes = [{ name: 'test', instance: new Node('http://127.0.0.1:1', { ignoreVersion: true }) }];

const inPageWallet = () => {
  const sdk = new AeSdk({ accounts: [first, second], nodes });
  return { sdk, switchTo: (address: string) => sdk.selectAccount(address as any) };
};

const extension = () => {
  const sdk = new AeSdkAepp({ name: 'test', nodes }) as any;
  sdk.rpcClient = {};
  const switchTo = (address: string) => {
    Object.assign(sdk, { _accounts: { current: { [address]: {} }, connected: {} } });
  };
  switchTo(first.address);
  return { sdk: sdk as AeSdkAepp, switchTo };
};

describe('AccountChangedError', () => {
  afterEach(() => changeLanguage('en'));

  it.each(SUPPORTED_LANGUAGES)('is translated and does not read as the user declining in $code', async ({ code }) => {
    await changeLanguage(code);
    const { message } = new AccountChangedError();

    expect(message).toBe(i18n.getResource(code, 'translation', 'common.accountChanged'));
    expect(message).not.toMatch(/reject|denied|cancel/i);
  });
});

describe.each([['an in-page wallet', inPageWallet], ['an extension', extension]])('pinSigner with %s', (_name, connect) => {
  it('keeps the address and the signer after the wallet switched', () => {
    const { sdk, switchTo } = connect();
    const pinned = pinSigner(sdk, first.address);
    switchTo(second.address);

    expect(sdk.address).toBe(second.address);
    expect(pinned.address).toBe(first.address);
    expect(pinned.getContext().onAccount?.address).toBe(first.address);
    // eslint-disable-next-line no-underscore-dangle
    expect(pinned._resolveAccount().address).toBe(first.address);
    expect(pinned.api).toBe(sdk.api);
  });

  it('refuses when the wallet already switched', () => {
    const { sdk, switchTo } = connect();
    switchTo(second.address);

    expect(() => pinSigner(sdk, first.address)).toThrow(AccountChangedError);
  });
});
