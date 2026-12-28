// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import {
  AccountMemory, AeSdk, AeSdkAepp, defaultProtocolParameters, encode, Encoding,
  getTransactionSignerAddress, Node, verifyMessageSignature,
} from '@aeternity/aepp-sdk';
import {
  afterEach, beforeEach, describe, expect, it, onTestFinished, vi,
} from 'vitest';
import { createFakeTradeNode } from '@/__tests__/helpers/fakeTradeNode';
import i18n, { changeLanguage, SUPPORTED_LANGUAGES } from '@/i18n';
import { initializeContractTyped } from '@/libs/initializeContractTyped';
import { AccountChangedError, pinSigner } from '../pinSigner';

const first = AccountMemory.generate();
const second = AccountMemory.generate();
const node = new Node('http://127.0.0.1:1', { ignoreVersion: true });
// All an account can do is sign, so this includes any method a later SDK adds.
const SIGNING_METHODS = Object.getOwnPropertyNames(AccountMemory.prototype)
  .filter((name) => name !== 'constructor');
// Returned once signed, so nothing is sent to the node.
const SIGN_ONLY = {
  innerTx: true, nonce: 1, ttl: 0, fee: 2e13, protocolParameters: defaultProtocolParameters,
} as const;

const inPageWallet = (instance = node) => {
  const sdk = new AeSdk({ accounts: [first, second], nodes: [{ name: 'test', instance }] });
  return { sdk, switchTo: (address: string) => sdk.selectAccount(address as any) };
};

const extension = (instance = node) => {
  const sdk = new AeSdkAepp({ name: 'test', nodes: [{ name: 'test', instance }] }) as any;
  // Signs with the account it is asked for, as the extension does.
  sdk.rpcClient = {
    request: async (method: string, { onAccount, ...params }: any) => {
      const account = [first, second].find(({ address }) => address === onAccount)!;
      return method === 'message.sign'
        ? { signature: Buffer.from(await account.signMessage(params.message)).toString('hex') }
        : { signedTransaction: await account.signTransaction(params.tx, params) };
    },
  };
  const switchTo = (address: string) => {
    Object.assign(sdk, { _accounts: { current: { [address]: {} }, connected: {} } });
  };
  switchTo(first.address);
  return { sdk: sdk as AeSdkAepp, switchTo };
};

describe('quick intent binding', () => {
  const makeAccount = (inline = true) => {
    const account = Object.assign(AccountMemory.generate(), { supportsQuickApproval: inline });
    const sign = vi.spyOn(account, 'signTransaction').mockResolvedValue('tx_signed');
    const sdk = new AeSdk({ accounts: [account], nodes: [{ name: 'test', instance: node }] });
    return { sdk, sign, address: account.address };
  };

  it('snapshots and consumes an intent only once per action, even with concurrent actions', async () => {
    const { sdk, sign, address } = makeAccount();
    const firstAction = { kind: 'post' as const, content: 'hello', media: ['image'] };
    const secondAction = { kind: 'like' as const, postId: '42_v3' };
    const post = pinSigner(sdk, address, () => true, firstAction).getContext().onAccount!;
    const like = pinSigner(sdk, address, undefined, secondAction).getContext().onAccount!;
    firstAction.media[0] = 'changed';
    const options = { networkId: 'ae_mainnet' };
    await Promise.all([
      like.signTransaction('tx_like', options),
      post.signTransaction('tx_post', options),
      like.signTransaction('tx_later', options),
    ]);
    expect(sign.mock.calls).toEqual([
      ['tx_like', { ...options, quickIntent: secondAction }],
      ['tx_post', { ...options, quickIntent: { ...firstAction, media: ['image'] } }],
      ['tx_later', options],
    ]);
    expect(options).toEqual({ networkId: 'ae_mainnet' });
  });

  it('never forwards an intent to a wallet that does not explicitly opt in', async () => {
    const { sdk, sign, address } = makeAccount(false);
    const signer = pinSigner(sdk, address, () => true, { kind: 'like', postId: '42_v3' });
    await signer.getContext().onAccount!.signTransaction('tx_like', {});
    expect(sign).toHaveBeenCalledWith('tx_like', {});
  });

  it('does not reuse an intent after a failed attempt', async () => {
    const { sdk, sign, address } = makeAccount();
    let active = true;
    const signer = pinSigner(sdk, address, () => active, { kind: 'like', postId: '42_v3' });
    const account = signer.getContext().onAccount!;
    active = false;
    await expect(account.signTransaction('tx_like', {})).rejects.toThrow(AccountChangedError);
    active = true;
    await account.signTransaction('tx_retry', {});
    expect(sign.mock.calls).toEqual([['tx_retry', {}]]);
  });
});

const CONTRACT = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
const ACI = [{
  contract: {
    name: 'Shop',
    kind: 'contract_main',
    typedefs: [],
    payable: false,
    functions: [{
      name: 'buy', arguments: [], returns: { tuple: [] }, payable: false, stateful: true,
    }],
  },
}];
type Shop = { buy: () => void };
const UNIT = encode(new Uint8Array([0x3f]), Encoding.ContractBytearray);

/** A node that takes contract calls, and lists them in `broadcasts`. */
async function startNode() {
  const fake = createFakeTradeNode({ callResult: () => UNIT });
  const server = createServer(async (request, response) => {
    const data = await text(request);
    const url = new URL(request.url!, 'http://127.0.0.1');
    const { status = 200, body } = fake.request(request.method!, url, data && JSON.parse(data));
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as { port: number };
  return { instance: new Node(`http://127.0.0.1:${port}`), broadcasts: fake.broadcasts };
}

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
  beforeEach(() => {
    vi.spyOn(node, 'getNetworkId').mockResolvedValue('ae_uat');
  });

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

  it('spends and signs messages as the account it was pinned to', async () => {
    const { sdk, switchTo } = connect();
    const pinned = pinSigner(sdk, first.address);
    switchTo(second.address);

    const { rawTx } = await pinned.spend(1, second.address, SIGN_ONLY);
    expect(getTransactionSignerAddress(rawTx)).toBe(first.address);
    const signature = await pinned.signMessage('hello');
    expect(verifyMessageSignature('hello', signature, first.address)).toBe(true);
  });

  it.each([
    ['the wallet', false],
    ['the app', true],
  ])('stops at the next signature once %s moved to another account', async (_who, appMoves) => {
    const { sdk, switchTo } = connect();
    let active: string = first.address;
    const pinned = pinSigner(sdk, first.address, (address) => address === active);
    await pinned.spend(1, second.address, SIGN_ONLY);

    if (appMoves) active = second.address;
    else switchTo(second.address);

    await expect(pinned.spend(1, second.address, SIGN_ONLY)).rejects.toThrow(AccountChangedError);
    await expect(pinned.signMessage('hello')).rejects.toThrow(AccountChangedError);
    await expect(pinned.getContext().onAccount!.signTransaction('tx_unused', {}))
      .rejects.toThrow(AccountChangedError);
  });

  it.each(SIGNING_METHODS)('asks for no %s once the account changed', async (method) => {
    const { sdk, switchTo } = connect();
    const account = pinSigner(sdk, first.address, () => true).getContext().onAccount as any;
    switchTo(second.address);

    await expect(account[method]()).rejects.toThrow(AccountChangedError);
  });

  it.each([
    ['finishes a contract call as the account it was pinned to', undefined, [first.address]],
    ['stops a contract call once the account changed', () => true, []],
  ])('%s', async (_outcome, isActiveAccount, callers) => {
    const { instance, broadcasts } = await startNode();
    const { sdk, switchTo } = connect(instance);
    const signer = pinSigner(sdk, first.address, isActiveAccount);
    const contract = await initializeContractTyped<Shop>(signer, { aci: ACI, address: CONTRACT });
    switchTo(second.address);

    const buying = contract.buy();

    if (isActiveAccount) await expect(buying).rejects.toThrow(AccountChangedError);
    else await buying;
    expect(broadcasts.map(({ call }) => call.callerId)).toEqual(callers);
  });

  it('refuses when the wallet already switched', () => {
    const { sdk, switchTo } = connect();
    switchTo(second.address);

    expect(() => pinSigner(sdk, first.address)).toThrow(AccountChangedError);
  });

  it('refuses when the app already left the account, even if the wallet did not', () => {
    const { sdk } = connect();

    expect(() => pinSigner(sdk, first.address, () => false)).toThrow(AccountChangedError);
  });
});

it('says the wallet is disconnected, not on another account, once its session closed', async () => {
  const { sdk } = extension();
  let active: string | undefined = first.address;
  const pinned = pinSigner(sdk, first.address, (address) => address === active);

  // What a closed session leaves behind, in the SDK and in the app.
  Object.assign(sdk, { rpcClient: undefined, _accounts: undefined });
  active = undefined;

  await expect(pinned.getContext().onAccount!.signTransaction('tx_unused', {}))
    .rejects.toThrow('You are not connected to Wallet');
});
