import { act, renderHook, waitFor } from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { getDefaultStore } from 'jotai';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { useDao } from '../useDao';

type FakeSdk = { name: string };

// The SDK the app currently hands out: the read-only one, then the wallet one once it connects.
let currentSdk: FakeSdk;
let balances: Record<string, Promise<bigint>>;
// Per SDK: how many next builds fail, and an optional gate that holds its build back.
let failures: Record<string, number>;
let gates: Record<string, Promise<void>>;
// Per DAO: holds its state read back until it resolves.
let stateReads: Record<string, Promise<void>>;
// Which SDK each lookup of the sale's DAO went through.
let lookups: string[];
let owner: string;

vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => ({ sdk: currentSdk }) }));

vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  initFallBack: async (sdk: FakeSdk) => {
    await gates[sdk.name];
    if (failures[sdk.name]) {
      failures[sdk.name] -= 1;
      throw new Error('node unreachable');
    }
    return {
      tokenContractInstance: async () => ({
        total_supply: async () => ({ decodedResult: 1000n }),
        meta_info: async () => ({ decodedResult: { symbol: 'WC', decimals: 18n } }),
        balance: async (account: string) => ({ decodedResult: await balances[account] }),
      }),
      checkAndGetDAO: async () => {
        lookups.push(sdk.name);
        const address = owner;
        return {
          address,
          sdkName: sdk.name,
          state: async () => {
            await stateReads[address];
            return { vote_timeout: 960n, votes: new Map(), token_sale: address };
          },
          balanceAettos: async () => '0',
        };
      },
    };
  },
}));

const SALE = 'ct_sale' as any;
const READ_ONLY = { name: 'read-only' };
const WALLET = { name: 'wallet' };

const renderDao = () => renderHook(() => useDao({ tokenSaleAddress: SALE }));
const daoSdk = (result: { current: { dao?: unknown } }) => (result.current.dao as any)?.sdkName;

beforeEach(() => {
  currentSdk = READ_ONLY;
  failures = {};
  gates = {};
  stateReads = {};
  owner = 'ct_first';
  lookups = [];
  balances = {};
  getDefaultStore().set(activeAccountAtom, undefined);
});

describe('useDao', () => {
  it('rebuilds the contracts when the wallet replaces the read-only SDK', async () => {
    const { result, rerender } = renderDao();
    await waitFor(() => expect(daoSdk(result)).toBe('read-only'));

    currentSdk = WALLET;
    rerender();

    await waitFor(() => expect(daoSdk(result)).toBe('wallet'));
  });

  it('tries the wallet rebuild again after it failed once', async () => {
    const { result, rerender } = renderDao();
    await waitFor(() => expect(daoSdk(result)).toBe('read-only'));

    failures.wallet = 1;
    currentSdk = WALLET;
    rerender();
    await waitFor(() => expect(failures.wallet).toBe(0));

    await act(() => result.current.init());

    expect(daoSdk(result)).toBe('wallet');
  });

  it('keeps the wallet contracts when the read-only build finishes after them', async () => {
    let release!: () => void;
    gates['read-only'] = new Promise((resolve) => { release = resolve; });
    const { result, rerender } = renderDao();

    currentSdk = WALLET;
    rerender();
    await waitFor(() => expect(daoSdk(result)).toBe('wallet'));

    release();
    await waitFor(() => expect(lookups).toContain('read-only'));
    await act(async () => {});

    expect(daoSdk(result)).toBe('wallet');
  });

  it('keeps the wallet contracts when the wallet drops and reconnects during a read-only build', async () => {
    currentSdk = WALLET;
    const { result, rerender } = renderDao();
    await waitFor(() => expect(daoSdk(result)).toBe('wallet'));

    let release!: () => void;
    gates['read-only'] = new Promise((resolve) => { release = resolve; });
    currentSdk = READ_ONLY;
    rerender();
    currentSdk = WALLET;
    rerender();
    release();
    await waitFor(() => expect(lookups).toContain('read-only'));
    await act(async () => {});

    expect(daoSdk(result)).toBe('wallet');
  });

  it('is not loaded while the wallet build still runs, even if the older build failed', async () => {
    let releaseReadOnly!: () => void;
    let releaseWallet!: () => void;
    gates['read-only'] = new Promise((resolve) => { releaseReadOnly = resolve; });
    gates.wallet = new Promise((resolve) => { releaseWallet = resolve; });
    failures['read-only'] = 1;
    const { result, rerender } = renderDao();
    currentSdk = WALLET;
    rerender();

    releaseReadOnly();
    await waitFor(() => expect(failures['read-only']).toBe(0));
    await act(async () => {});
    expect(result.current.loaded).toBe(false);

    releaseWallet();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(daoSdk(result)).toBe('wallet');
  });

  it('follows the sale to its new DAO, without the old state meanwhile', async () => {
    const { result } = renderDao();
    await waitFor(() => expect(result.current.state).toMatchObject({ token_sale: 'ct_first' }));

    let answerOld!: () => void;
    let answerNew!: () => void;
    stateReads = {
      ct_first: new Promise((resolve) => { answerOld = resolve; }),
      ct_second: new Promise((resolve) => { answerNew = resolve; }),
    };
    act(() => { result.current.updateState(); });
    owner = 'ct_second';
    act(() => { result.current.init(); });
    await waitFor(() => expect(result.current.state).toBeUndefined());
    expect(result.current.loaded).toBe(false);

    await act(async () => answerOld());
    expect(result.current.state).toBeUndefined();

    await act(async () => answerNew());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.state).toMatchObject({ token_sale: 'ct_second' });
  });

  it('never shows one account the token balance of another, however late it is read', async () => {
    let finishFirst!: (amount: bigint) => void;
    let finishSecond!: (amount: bigint) => void;
    balances = {
      ak_first: new Promise((resolve) => { finishFirst = resolve; }),
      ak_second: new Promise((resolve) => { finishSecond = resolve; }),
    };
    const switchTo = (account: string) => act(async () => {
      getDefaultStore().set(activeAccountAtom, account);
    });
    await switchTo('ak_first');
    const { result } = renderDao();
    await waitFor(() => expect(result.current.loaded).toBe(false));
    await act(async () => {});

    await switchTo('ak_second');
    await act(async () => finishSecond(7n));
    expect(result.current.userTokenBalance).toBe(7n);

    await act(async () => finishFirst(5n));
    expect(result.current.userTokenBalance).toBe(7n);

    balances.ak_third = new Promise(() => {});
    await switchTo('ak_third');
    expect(result.current.userTokenBalance).toBeUndefined();
  });
});
