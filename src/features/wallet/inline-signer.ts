/**
 * The inline signer.
 *
 * `InlineWalletSigner` is AccountBase-shaped and signs IN-PAGE by, on EVERY call:
 *   1. running the caller-supplied `UnlockProvider` — this performs USER
 *      VERIFICATION (a WebAuthn PRF ceremony, or the passphrase prompt) and
 *      returns the factor's KEK. There is NO cached unlock;
 *   2. unwrapping the DEK + unsealing the mnemonic (transient);
 *   3. deriving the active account's key and signing;
 *   4. dropping the references (R-05: a JS string can't be truly zeroed — the
 *      guarantee is that nothing survives this scope, not that memory is wiped).
 *
 * THE non-negotiable rule (the custody decision, the threat model): user-verification per
 * signature, no session-cached seed. Do not add a "unlock once, sign many"
 * fast-path — that collapses the same-origin custody model. The UnlockProvider
 * is also where the WYSIWYS transaction confirmation must be shown to the user
 * before it returns a KEK (the confirm UI lives in the provider, wired at P4
 * integration; this core stays UI-agnostic and unit-testable).
 *
 * SCOPE of "no session-cached seed" (the chat-key exception): that rule governs the
 * MNEMONIC and the AE SPENDING key — this signer and the vault they flow through
 * are untouched by the chat work and still cache nothing. A SEPARATE, nostr-ONLY
 * key derived from the same seed MAY be session-cached for chat, behind the chat-key exception's
 * fenced exception (`features/chat/identity/nostr-session.ts`,
 * `features/wallet/nostr-key.ts`). That exception returns a nostr-only handle and
 * never a spending key, so it does not weaken anything above. Do NOT read it as
 * license to add a session cache on THIS path.
 */
import { type Encoded } from '@aeternity/aepp-sdk';
import { deriveSigner } from './derivation';
import { unlockVault, type VaultRecord } from './vault-record';

/**
 * What the signer is about to sign, handed to the UnlockProvider so the confirm
 * UI can show the exact payload (WYSIWYS) and bind the user-verification to THIS
 * signature — not merely to "a signature".
 */
export type SigningContext =
  /** the exact bytes being signed: the `tx_…` string, or the message text. */
  | { kind: 'transaction'; payload: string; networkId?: string; innerTx?: boolean }
  | { kind: 'message'; payload: string; networkId?: string }
  /**
   * Not a signature: unlocking the chat identity. The derived nostr key is then
   * cached for a rolling idle window (`nostr-session.ts`), so the prompt must
   * say so — the one-signature wording every other unlock carries is the
   * opposite of what this grant does.
   */
  | { kind: 'chat-session'; idleMinutes: number }
  /** Not a signature either: deriving the identity that signs the link proof. */
  | { kind: 'nostr-link' }
  /** Not a signature: deriving the next account's public address. */
  | { kind: 'add-account' }
  /** Not a signature: showing the recovery phrase so the user can back it up. */
  | { kind: 'export-phrase' };

/**
 * Performs user-verification and returns the KEK for one of the vault's factors.
 * Implementations: passphrase prompt (kekFromPassphrase) or WebAuthn PRF
 * (evaluatePrf → kekFromHighEntropy). MUST re-verify on every call.
 *
 * `context` describes what the unlock is FOR. The signing path
 * (`InlineWalletSigner`) always provides a `transaction`/`message` context, and
 * when one is present the provider MUST show the payload to the user (WYSIWYS)
 * before releasing a KEK. The non-signing kinds carry no payload but still name
 * the grant, because a prompt that cannot say what it is authorising defaults to
 * describing a one-shot signature — which for `chat-session` is untrue. Context
 * is absent only for factor enrollment / recovery. NOTE (P4/SR):
 * showing the payload and binding the KEK release to it is enforced only by the
 * provider — the core cannot attest UV happened or that this payload was shown.
 * The passkey provider SHOULD make this binding cryptographic (WebAuthn PRF
 * challenge = H(payload, networkId)) so a KEK obtained for payload A cannot sign
 * payload B. Tracked as a requirement on the P4 UnlockProvider + its SR review.
 */
export type UnlockProvider = (
  record: VaultRecord,
  context?: SigningContext,
  signal?: AbortSignal,
) => Promise<{ factorId: string; kek: CryptoKey }>;

export interface InlineWalletSignerOpts {
  /** the active account's public address (cleartext manifest data). */
  address: string;
  /** the account index to derive under the vault's mnemonic. */
  index: number;
  /** the encrypted vault record. */
  record: VaultRecord;
  /** user-verification + KEK provider (runs every signature). */
  unlock: UnlockProvider;
  /** default network id for signing; a per-call option overrides it. */
  networkId?: string;
}

interface SignOptions {
  networkId?: string;
  innerTx?: boolean;
  /** Withdraws the confirmation prompt if the caller gives up before the user answers. */
  signal?: AbortSignal;
  [k: string]: unknown;
}

export class InlineWalletSigner {
  readonly address: Encoded.AccountAddress;

  readonly #index: number;

  readonly #record: VaultRecord;

  readonly #unlock: UnlockProvider;

  readonly #networkId?: string;

  constructor(opts: InlineWalletSignerOpts) {
    this.address = opts.address as Encoded.AccountAddress;
    this.#index = opts.index;
    this.#record = opts.record;
    this.#unlock = opts.unlock;
    this.#networkId = opts.networkId;
  }

  /**
   * Run one UV ceremony (bound to `context`), derive the signing key transiently,
   * assert it matches the advertised address, hand it to `use`, and drop it.
   * Every public sign method goes through here → UV-per-signature.
   */
  async #withSigningAccount<T>(
    context: SigningContext,
    use: (account: ReturnType<typeof deriveSigner>) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    // ← USER VERIFICATION, every call, bound to THIS payload (the confirm UI in
    //   the provider sees `context` and must show it before returning a KEK).
    const { factorId, kek } = await this.#unlock(this.#record, context, signal);
    let mnemonic: string | undefined;
    let account: ReturnType<typeof deriveSigner> | undefined;
    try {
      ({ mnemonic } = await unlockVault(this.#record, factorId, kek));
      account = deriveSigner(mnemonic, this.#index);
      // Bind advertised address ↔ signing key: REFUSE to sign under a key that
      // does not derive `this.address`. Guards a vault swap between account
      // install and this signature (the device's single RECORD_KEY='vault' can
      // be overwritten by a restore/import) or a mismatched (address, index) —
      // either would otherwise emit a valid signature the SDK/WYSIWYS
      // misattributes to `this.address`.
      if (account.address !== this.address) {
        throw new Error(
          'inline wallet: derived key does not match the expected account address — refusing to sign',
        );
      }
      // The caller can give up while the vault decrypts, after the prompt has closed.
      signal?.throwIfAborted();
      // Not React's `use()` — this is the caller's callback parameter (see the signature
      // above); eslint-plugin-react-hooks 7 matches the bare identifier.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      return await use(account);
    } finally {
      account = undefined; // drop the key-bearing account; no cache survives this scope
      mnemonic = undefined; // drop the decrypted-seed reference (R-05: best-effort)
    }
  }

  async signTransaction(
    tx: Encoded.Transaction,
    options?: SignOptions,
  ): Promise<Encoded.Transaction> {
    // Resolve once, so the network shown to the provider (WYSIWYS) is EXACTLY the
    // one handed to the SDK — even if a caller passes networkId: undefined.
    const networkId = options?.networkId ?? this.#networkId;
    return this.#withSigningAccount(
      {
        kind: 'transaction', payload: tx, networkId, ...(options?.innerTx === true ? { innerTx: true } : {}),
      },
      (account) => account.signTransaction(tx, { ...options, networkId }),
      options?.signal,
    );
  }

  async signMessage(message: string): Promise<Uint8Array> {
    return this.#withSigningAccount(
      { kind: 'message', payload: message },
      (account) => account.signMessage(message),
    );
  }
}

export function createInlineWalletSigner(opts: InlineWalletSignerOpts): InlineWalletSigner {
  return new InlineWalletSigner(opts);
}
