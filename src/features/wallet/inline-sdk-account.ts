/**
 * inline-sdk-account.ts — the SDK-facing account adapter for the inline wallet.
 *
 * This is the P4-integration bridge between the tested signing core
 * (`InlineWalletSigner`, see `inline-signer.ts`) and the æternity SDK's
 * `staticAeSdk.addAccount(...)` install point in `AeSdkProvider.tsx`. It exposes
 * exactly the surface the existing delegated account exposes
 * (`createDelegatedSignerAccount` — `address` + `signTransaction` + `signMessage`)
 * so it is a structural drop-in the SDK accepts without an `instanceof` check.
 *
 * What it adds over `InlineWalletSigner`:
 *  - loads the encrypted `VaultRecord` from the device (`VaultStore`) — the SDK
 *    installs accounts synchronously with only an address, but the inline signer
 *    needs the vault; so the load happens lazily, inside each sign call;
 *  - the vault is (re)loaded on EVERY signature, so a later factor add/remove is
 *    always reflected and no decrypted state is ever held between calls.
 *
 * It changes NOTHING about the custody guarantees: user-verification + unseal
 * happen inside `InlineWalletSigner` on every signature (no cached seed). The
 * `unlock` provider passed in is where the
 * per-signature UV + WYSIWYS confirm UI lives; this adapter stays UI-agnostic
 * and unit-testable.
 *
 * GATED: `AeSdkProvider.makeSigner` installs this only when `isStandalone()`
 * (the app is running as an installed PWA) AND the address is a known inline
 * account in the cleartext manifest — so in a plain browser tab this is never
 * reached. The per-signature UV + WYSIWYS confirm it depends on lives in
 * `components/WalletSignPrompt.tsx`, reached through `unlock-broker.ts`.
 * Exposing this to real users remains a separate gated decision: device matrix,
 * independent review, CSP enforced.
 */
import {
  getBalance, getExecutionCost, InvalidTxError, Tag, unpackTx, type Encoded, type Node,
} from '@aeternity/aepp-sdk';
import type { UnlockProvider } from './inline-signer';
import type { VaultStore } from './vault-store';

interface SignOptions {
  networkId?: string;
  innerTx?: boolean;
  onNode?: Node;
  checkBalanceBeforeSigning?: boolean;
  [k: string]: unknown;
}

const BALANCE_CHECK_TIMEOUT_MS = 2_000;

async function readBalance(onNode: Node, address: Encoded.AccountAddress) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Let the wait expire without aborting a request the SDK may share.
    return await Promise.race([
      getBalance(address, { onNode }).then(BigInt),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), BALANCE_CHECK_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function refuseUnaffordable(
  tx: Encoded.Transaction,
  address: Encoded.AccountAddress,
  options?: SignOptions,
) {
  if (!options?.checkBalanceBeforeSigning || !options.onNode || options.innerTx === true) return;

  let cost: bigint;
  try {
    const call = unpackTx(tx);
    if (call.tag !== Tag.ContractCallTx || call.callerId !== address) return;
    cost = getExecutionCost(tx);
  } catch {
    return;
  }

  const balance = await readBalance(options.onNode, address);
  if (balance === undefined || balance >= cost) return;

  const message = `Account balance ${balance} is not enough to execute the transaction that costs ${cost}`;
  const shortfall = { key: 'InsufficientBalance', message, checkedKeys: ['amount', 'fee', 'gasLimit', 'gasPrice'] };
  throw new InvalidTxError(`Transaction verification errors: ${message}`, [shortfall], tx);
}

export interface InlineSdkAccountOpts {
  /** the active account's public address (cleartext manifest data). */
  address: string;
  /** the account index to derive under the vault's mnemonic. */
  index: number;
  /** device vault store the encrypted record is loaded from, per signature. */
  store: VaultStore;
  /** user-verification + KEK provider; runs on every signature (the UI hook). */
  unlock: UnlockProvider;
  /** default network id for signing; a per-call option overrides it. */
  networkId?: string;
}

/**
 * Structural `AccountBase`-shaped account the SDK's `addAccount()` accepts —
 * mirrors `createDelegatedSignerAccount`'s live surface (address +
 * signTransaction + signMessage), plus the rest of the `AccountBase` sign
 * surface as loud, labelled throwers.
 *
 * The SDK's `addAccount` does no shape validation and calls account methods by
 * direct passthrough. The app's flows only ever call signTransaction /
 * signMessage today (same as the delegated account), but a future SDK entrypoint
 * (JWT `unsafeSign`, typed-data, AENS/oracle `signDelegation`) would otherwise
 * hit an uncaught `TypeError: … is not a function`. These stubs fail loud and
 * labelled instead — matching the P1 `EncryptedHdAccount`'s defensive posture.
 */
export interface InlineSdkAccount {
  readonly address: Encoded.AccountAddress;
  signTransaction(tx: Encoded.Transaction, options?: SignOptions): Promise<Encoded.Transaction>;
  signMessage(message: string): Promise<Uint8Array>;
  unsafeSign(): Promise<never>;
  sign(): Promise<never>;
  signTypedData(): Promise<never>;
  signDelegation(): Promise<never>;
}

const notSupported = (method: string): never => {
  throw new Error(`inline wallet: ${method}() is not supported`);
};

export function createInlineSdkAccount(opts: InlineSdkAccountOpts): InlineSdkAccount {
  const address = opts.address as Encoded.AccountAddress;
  // Load the encrypted vault fresh and build the (stateless) signer per call.
  // The record is only ciphertext; UV + unseal + derive + sign + drop all happen
  // inside InlineWalletSigner, once per signature.
  //
  // `inline-signer` is imported DYNAMICALLY on purpose: this adapter is
  // constructed from `AeSdkProvider`'s synchronous signer factory, which every
  // user loads, whereas the signer pulls in the crypto stack (argon2id/hkdf via
  // @noble, the vault envelope). Deferring it to the first signature keeps that
  // stack out of the app's main chunk — the same discipline
  // `ConnectWalletButton` applies to the onboarding screen.
  async function signerNow() {
    const record = await opts.store.load();
    if (!record) throw new Error('inline wallet: no vault found on this device');
    const { createInlineWalletSigner } = await import('./inline-signer');
    return createInlineWalletSigner({
      address: opts.address,
      index: opts.index,
      record,
      unlock: opts.unlock,
      networkId: opts.networkId,
    });
  }

  return {
    address,
    async signTransaction(tx, options) {
      await refuseUnaffordable(tx, address, options);
      return (await signerNow()).signTransaction(tx, options);
    },
    async signMessage(message) {
      return (await signerNow()).signMessage(message);
    },
    async unsafeSign() { return notSupported('unsafeSign'); },
    async sign() { return notSupported('sign'); },
    async signTypedData() { return notSupported('signTypedData'); },
    async signDelegation() { return notSupported('signDelegation'); },
  };
}
