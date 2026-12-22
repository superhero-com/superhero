import type { AeSdkBase } from '@aeternity/aepp-sdk';
import i18n from '@/i18n';

/**
 * The wallet signs for another account than the one that started the action. Many screens show an
 * error's message as it is, and some take "rejected", "denied" or "cancelled" in it for the user
 * declining, so the text must stay clear of those words.
 */
export class AccountChangedError extends Error {
  constructor() {
    super(i18n.t('common.accountChanged'));
    this.name = 'AccountChangedError';
  }
}

/**
 * `sdk`, held to the account it signs with now. The SDK looks its account up again for every call,
 * so after a wallet switch the rest of an action would otherwise read and sign for the new one.
 * Contracts built from the result keep the account as well.
 */
export function pinSigner<Sdk extends AeSdkBase>(sdk: Sdk, expectedAccount: string): Sdk {
  // eslint-disable-next-line no-underscore-dangle
  const account = sdk._resolveAccount();
  if (account.address !== expectedAccount) throw new AccountChangedError();

  const pinned: Partial<Record<PropertyKey, unknown>> = {
    address: account.address,
    getContext: (options = {}) => sdk.getContext({ onAccount: account, ...options }),
    _resolveAccount: (other = account) => (
      sdk._resolveAccount(other) // eslint-disable-line no-underscore-dangle
    ),
  };
  return new Proxy(sdk, {
    get(target, key) {
      if (key in pinned) return pinned[key];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
