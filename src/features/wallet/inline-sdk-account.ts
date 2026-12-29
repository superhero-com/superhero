/**
 * Inline account installed by AeSdkProvider for locally managed addresses.
 * Manual signing always uses InlineWalletSigner. The sole exception is an
 * explicitly enabled grant in a dedicated, budget-limited worker. Check the
 * current encrypted vault on both paths, including after restores.
 */
import {
  getBalance, getExecutionCost, InvalidTxError, Tag, unpackTx, type Encoded, type Node,
} from '@aeternity/aepp-sdk';
import type { ScheduledPostText, UnlockProvider } from './inline-signer';
import { prepareQuickApproval } from './quick-approval';
import type { QuickIntent } from './quick-policy';
import type { UnlockResult } from './unlock-broker';
import type { VaultRecord } from './vault-record';
import type { VaultStore } from './vault-store';

interface SignOptions {
  networkId?: string;
  innerTx?: boolean;
  quickIntent?: QuickIntent;
  signal?: AbortSignal;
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
  readonly supportsQuickApproval: true;
  signTransaction(tx: Encoded.Transaction, options?: SignOptions): Promise<Encoded.Transaction>;
  signMessage(message: string): Promise<Uint8Array>;
  /** One confirmation for the post and its payment. Always asks, also during quick approvals. */
  signScheduledPost(
    post: ScheduledPostText,
    payment?: Encoded.Transaction,
  ): Promise<{ signature: Uint8Array; payment?: Encoded.Transaction }>;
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
  // Manual path: build the stateless signer from a freshly loaded vault.
  // `inline-signer` is imported DYNAMICALLY on purpose: this adapter is
  // constructed from `AeSdkProvider`'s synchronous signer factory, which every
  // user loads, whereas the signer pulls in the crypto stack (argon2id/hkdf via
  // @noble, the vault envelope). Deferring it to the first signature keeps that
  // stack out of the app's main chunk — the same discipline
  // `ConnectWalletButton` applies to the onboarding screen.
  async function signerNow(unlock: UnlockProvider = opts.unlock, record?: VaultRecord) {
    const vault = record ?? await opts.store.load();
    if (!vault) throw new Error('inline wallet: no vault found on this device');
    const { createInlineWalletSigner } = await import('./inline-signer');
    return createInlineWalletSigner({
      address: opts.address,
      index: opts.index,
      record: vault,
      unlock,
      networkId: opts.networkId,
    });
  }

  return {
    address,
    supportsQuickApproval: true,
    async signTransaction(tx, options) {
      await refuseUnaffordable(tx, address, options);
      const { quickIntent, ...manual } = options ?? {};
      const networkId = manual.networkId ?? opts.networkId;
      if (!quickIntent || !networkId || networkId !== opts.networkId || manual.innerTx) {
        return (await signerNow()).signTransaction(tx, manual);
      }
      const record = await opts.store.load();
      if (!record) throw new Error('inline wallet: no vault found on this device');
      const quick = await prepareQuickApproval({
        address, index: opts.index, record, networkId, signal: manual.signal,
      }, { tx, intent: quickIntent });
      if (quick?.kind === 'signed') return quick.signed;

      // The first action still goes through the complete review and signing
      // path. Permission cannot come from SDK options or a persisted flag.
      let grant: UnlockResult | undefined;
      const unlock: UnlockProvider = async (vault, context, signal) => {
        if (!quick || context?.kind !== 'transaction') return opts.unlock(vault, context, signal);
        const result = await opts.unlock(vault, { ...context, quickLimit: quick.limit }, signal);
        if (result.startQuick === true) grant = result;
        return result;
      };
      const signed = await (await signerNow(unlock, record)).signTransaction(tx, manual);
      if (grant && quick) await quick.start(grant);
      manual.signal?.throwIfAborted();
      return signed;
    },
    async signMessage(message) {
      return (await signerNow()).signMessage(message);
    },
    async signScheduledPost(post, payment) {
      return (await signerNow()).signScheduledPost(post, payment);
    },
    async unsafeSign() { return notSupported('unsafeSign'); },
    async sign() { return notSupported('sign'); },
    async signTypedData() { return notSupported('signTypedData'); },
    async signDelegation() { return notSupported('signDelegation'); },
  };
}
