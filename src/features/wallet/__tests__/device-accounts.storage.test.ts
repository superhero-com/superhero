import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  DEVICE_ACCOUNTS_EVENT, commitManifest, deviceAccountsFor,
} from '../device-accounts';
import { loadManifest } from '../manifest-store';
import type { WalletManifest } from '../types';

const A0 = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';
const A1 = 'ak_second';
const A2 = 'ak_third';

const three = (): WalletManifest => ({
  accounts: [
    { index: 0, address: A0, label: 'Account 1' },
    { index: 1, address: A1, label: 'Account 2' },
    { index: 2, address: A2, label: 'Account 3' },
  ],
  activeAddress: A1,
});

describe('device accounts: storage', () => {
  beforeEach(() => localStorage.clear());

  it('commits to the manifest and tells the UI', () => {
    const seen = vi.fn();
    window.addEventListener(DEVICE_ACCOUNTS_EVENT, seen);
    commitManifest(three());
    window.removeEventListener(DEVICE_ACCOUNTS_EVENT, seen);
    expect(loadManifest()).toEqual(three());
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('lists accounts only for an address of this device wallet', () => {
    commitManifest(three());
    expect(deviceAccountsFor(A2)?.accounts).toHaveLength(3);
    // An extension or wallet app address: one account, nothing to switch to.
    expect(deviceAccountsFor('ak_externalWallet')).toBeNull();
    expect(deviceAccountsFor(null)).toBeNull();
  });
});
