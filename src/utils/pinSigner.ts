import type { AccountBase, AeSdkBase, Encoded } from '@aeternity/aepp-sdk';
import type { QuickIntent } from '@/features/wallet/quick-policy';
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

const SIGNING_METHODS: PropertyKey[] = [
  'sign', 'unsafeSign', 'signTransaction', 'signMessage', 'signTypedData', 'signDelegation',
] satisfies (keyof AccountBase)[];

const bound = (target: object, key: PropertyKey, self: object = target): unknown => {
  const value: unknown = Reflect.get(target, key, target);
  return typeof value === 'function' ? value.bind(self) : value;
};

/** `account`, running `assertCurrent` right before each signature it is asked for. */
function guardSignatures(
  account: AccountBase,
  assertCurrent: () => void,
  quickIntent?: QuickIntent,
): AccountBase {
  // The allowance follows only this action, even if another action starts before it signs.
  let pending = quickIntent && structuredClone(quickIntent);
  return new Proxy(account, {
    get(target, key) {
      const value = bound(target, key);
      if (!SIGNING_METHODS.includes(key) || typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        const intent = pending;
        pending = undefined;
        assertCurrent();
        if (key === 'signTransaction' && intent) {
          return value(args[0], { ...args[1] as object, quickIntent: intent });
        }
        return value(...args);
      };
    },
  });
}

/**
 * `sdk`, held to the account it signs with now. The SDK looks its account up again for every call,
 * so after a wallet switch the rest of an action would otherwise read and sign for the new one.
 * Contracts built from the result keep the account as well.
 *
 * An action finishes as that account, whatever the wallet switches to meanwhile. Pass
 * `isActiveAccount` (from `useAeSdk`) to stop it at its next signature instead, once the app or
 * the wallet moved to another account.
 * Only a supporting inline account receives the optional intent on its first signing attempt.
 */
export function pinSigner<Sdk extends AeSdkBase>(
  sdk: Sdk,
  expectedAccount: string,
  isActiveAccount?: (address: string) => boolean,
  quickIntent?: QuickIntent,
): Sdk {
  // eslint-disable-next-line no-underscore-dangle
  const selected = sdk._resolveAccount();
  if (selected.address !== expectedAccount
    || (isActiveAccount && !isActiveAccount(expectedAccount))) {
    throw new AccountChangedError();
  }
  const { address } = selected;
  const intent = quickIntent && 'supportsQuickApproval' in selected
    && selected.supportsQuickApproval === true ? quickIntent : undefined;
  const account = isActiveAccount || intent ? guardSignatures(selected, () => {
    // The wallet first: once disconnected it says so itself, while the app has no account then.
    if (sdk.address !== address || (isActiveAccount && !isActiveAccount(address))) {
      throw new AccountChangedError();
    }
  }, intent) : selected;

  const orPinned = <Other>(other: Other) => (
    other === undefined || other === address ? account : other
  );
  const pinned: Partial<Record<PropertyKey, unknown>> = {
    address,
    getContext: ({ onAccount, ...options }: Parameters<Sdk['getContext']>[0] = {}) => (
      sdk.getContext({ ...options, onAccount: orPinned(onAccount) })
    ),
    _resolveAccount: (other: AccountBase | Encoded.AccountAddress | undefined) => (
      sdk._resolveAccount(orPinned(other)) // eslint-disable-line no-underscore-dangle
    ),
  };
  return new Proxy(sdk, {
    get(target, key, self) {
      // Bound to the pinned sdk: `spend`, `signMessage` and the like look their account up on it.
      return key in pinned ? pinned[key] : bound(target, key, self);
    },
  });
}
