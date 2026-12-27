import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import '@/features/manifesto/ink.css';
import './WalletSetup.css';
import {
  ShieldCheck, KeyRound, CircleCheck, Download, Lock, Loader2, Wallet, ChevronLeft,
  CircleAlert, Trash2, Fingerprint, LifeBuoy, Copy, Sparkles, Eye, EyeOff, Share2, type LucideIcon,
} from 'lucide-react';
import AeButton, { type AeButtonProps } from '@/components/AeButton';
import { Button } from '@/components/ui/button';
import { AeCard } from '@/components/ui/ae-card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { isStandalone } from '@/utils/displayMode';
import { track } from '@/lib/journey';
import { generateMnemonic, isValidMnemonic, normalizeMnemonic } from '../mnemonic';
import {
  assessPassphrase, generatePassphrase, isEstimatorReady, loadPassphraseEstimator,
} from '../passphrase';
import {
  addPasskeyFactor, addRecoveryCodeFactor, commitRecoveredWallet, createWalletFromPasskey,
  deriveRecoveredWallet, hasFactor, importWalletWithDek, isPasskeyDerived, passkeyUnlockProvider,
  passphraseUnlockProvider, recordMnemonicBackedUp, type RecoveredWalletMaterial,
} from '../wallet-lifecycle';
import { checkAccountUsage, type AccountUsage } from '../account-usage';
import { isPlatformAuthenticatorAvailable, RP_ID } from '../webauthn';
import {
  clearManifest, loadManifest, manifestForFirstAccount, saveManifest,
} from '../manifest-store';
import { deriveAccount } from '../derivation';
import { createIndexedDbVaultStore } from '../vault-store';
import type { VaultStore } from '../vault-store';
import { unlockVault, type VaultRecord } from '../vault-record';
import { QuickApprovalSettings } from './QuickApprovalSettings';

/**
 * The inline-wallet onboarding flow.
 *
 * Order is load-bearing, not cosmetic: the written mnemonic is
 * shown and VERIFIED before any vault exists, then the passphrase factor creates
 * it, then the optional device passkey and the MANDATORY recovery code are
 * enrolled onto the already-unlocked DEK. Backup precedes custody because
 * IndexedDB eviction, a lost passphrase and Apple's PRF-rekey bug are each
 * individually unrecoverable if the only copy of the seed is the wrapped one.
 *
 * Nothing here persists a mnemonic, passphrase, recovery code, or DEK in the
 * clear — `importWalletWithDek` builds the encrypted envelope, and the transient
 * DEK held in component state for the enrollment steps is dropped at `done`.
 */

type Step =
  | 'exists'
  | 'choose'
  | 'recover-confirm'
  | 'create-show'
  | 'create-verify'
  | 'import-enter'
  | 'passphrase'
  | 'creating'
  | 'protect'
  | 'recovery'
  | 'passkey-mnemonic'
  | 'done';

const defaultStore = createIndexedDbVaultStore();

const WALLET_CTA = 'wallet-setup-action';

const PrimaryButton = ({ className, children, ...props }: AeButtonProps) => (
  <AeButton variant="primary" fullWidth className={cn(WALLET_CTA, className)} {...props}>
    {children}
  </AeButton>
);

// Stepper progress affordance (DESIGN-03). Monotonic along each path — create:
// show → verify → passphrase; import: enter → passphrase. Approximate fractions;
// drives the persistent top progress bar. choose/exists/done have no bar.
const STEP_PROGRESS: Partial<Record<Step, number>> = {
  'create-show': 0.15,
  'create-verify': 0.3,
  'recover-confirm': 0.3,
  'import-enter': 0.2,
  passphrase: 0.45,
  creating: 0.6,
  protect: 0.75,
  recovery: 0.9,
  'passkey-mnemonic': 0.9,
  done: 1,
};

/** field-status colour: neutral while empty, green when ok, red when invalid. */
const fieldClass = (empty: boolean, ok: boolean): string => {
  if (empty) return 'text-muted-foreground';
  return ok ? 'text-emerald-400' : 'text-rose-400';
};

// Four-segment strength meter driven by the zxcvbn score (0–4). Segments fill and
// take a colour band as the estimate climbs, so the weak-passphrase reject state is
// visible before the user submits rather than only as an error on the button.
const STRENGTH_FILL = ['bg-rose-500', 'bg-rose-500', 'bg-amber-500', 'bg-[#1161FE]', 'bg-emerald-500'];
type StrengthMeterProps = { score: 0 | 1 | 2 | 3 | 4; pending?: boolean };
const StrengthMeter = ({ score, pending = false }: StrengthMeterProps) => (
  <div className="mb-2 flex gap-1" aria-hidden="true">
    {[0, 1, 2, 3].map((i) => {
      // While the estimator loads, pulse a neutral fill — an empty meter reads as
      // "weak" and would wrongly push the user to retype a fine passphrase.
      const fill = pending ? 'bg-muted animate-pulse' : STRENGTH_FILL[score];
      const active = pending || i < score;
      return (
        <div
          key={i}
          className={cn('h-1 flex-1 rounded-full transition-colors', active ? fill : 'bg-muted')}
        />
      );
    })}
  </div>
);

// No artwork behind addresses, recovery words or form fields.
const IconChip = ({ icon: Icon, spin = false, tone = 'brand' }:
{ icon: LucideIcon; spin?: boolean; tone?: 'brand' | 'success' }) => (
  <div className="wallet-setup-icon" data-tone={tone} aria-hidden="true">
    <Icon size={22} className={spin ? 'animate-spin' : undefined} />
  </div>
);

const heading = 'wallet-setup-heading';
const description = 'text-sm text-muted-foreground mb-4';

/**
 * Extracted so every failable step can render errors cheaply — `choose` and
 * `creating` had none, so their failures were invisible.
 */
const ErrorNote = ({ error }: { error: string }) => {
  if (!error) return null;
  return (
    <div role="alert" className="mb-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error}</span>
    </div>
  );
};

/**
 * One create path on the `choose` screen — passkey or recovery phrase.
 *
 * Rendered as a bordered panel with its own icon, title, explanation and CTA
 * rather than a bare button, so the two options read as a genuine choice with
 * stated trade-offs instead of a primary action plus an afterthought. Disabled
 * state is used for "this device can't do passkeys": the option stays visible
 * and explains itself rather than vanishing, which would leave the user
 * wondering whether they missed something.
 */
type OptionCardProps = {
  icon: LucideIcon;
  title: string;
  body: string;
  cta: string;
  onClick: () => void;
  recommended?: boolean;
  disabled?: boolean;
};

const OptionCard = ({
  icon: Icon, title, body, cta, onClick, recommended = false, disabled = false,
}: OptionCardProps) => (
  <div
    className={cn(
      'mb-3 rounded-2xl border p-4 transition-colors',
      disabled
        ? 'border-border bg-muted/20 opacity-60'
        : 'border-glass-border bg-white/[0.03] hover:bg-white/[0.05]',
    )}
  >
    <div className="mb-1.5 flex items-center gap-2">
      <Icon className={cn('h-4 w-4 shrink-0', disabled ? 'text-muted-foreground' : 'text-[#70efed]')} />
      <span className="text-sm font-semibold">{title}</span>
      {recommended && !disabled && (
        <span className="wallet-setup-badge">
          Recommended
        </span>
      )}
    </div>
    <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{body}</p>
    <AeButton
      variant={recommended && !disabled ? 'primary' : 'ghost'}
      fullWidth
      disabled={disabled}
      className={recommended && !disabled ? WALLET_CTA : undefined}
      onClick={onClick}
    >
      {cta}
    </AeButton>
  </div>
);

/**
 * Where the caller already decided how the wallet comes into being.
 *
 * The connect modal offers the choice — passkey card, wallet card — so the
 * flow must not ask it again on a second screen. `passkey` runs the ceremony
 * the moment the vault probe confirms there is nothing here yet; `import`
 * opens straight onto the phrase field; `phrase` opens straight onto a new
 * recovery phrase, the card's way in on a device that can't create a passkey.
 * `restore` opens the saved passkey guide and waits for explicit confirmation.
 * Left unset, the flow starts on its own `choose` screen (WalletLab, tests).
 */
export type OnboardingEntry = 'passkey' | 'import' | 'phrase' | 'restore';

interface Props {
  store?: VaultStore;
  entry?: OnboardingEntry;
  onComplete?: (record: VaultRecord, firstAddress: string) => void;
  /**
   * Back out of the first screen to whatever launched the flow. Only meaningful
   * with `entry`: the modal's own options are the previous screen, so Back on
   * the phrase field or the passkey fallback returns there instead of to a
   * `choose` screen the user never saw.
   */
  onCancel?: () => void;
}

const WalletOnboarding = ({
  store = defaultStore, entry, onComplete, onCancel,
}: Props) => {
  const [step, setStep] = useState<Step>('choose');
  const [mnemonic, setMnemonic] = useState('');
  const [importText, setImportText] = useState('');
  const [verifyIdx, setVerifyIdx] = useState<[number, number]>([0, 1]);
  const [verifyIn, setVerifyIn] = useState<[string, string]>(['', '']);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  // Set when the user takes the recommended path and generates a passphrase, so it
  // can be shown in the clear for them to record (mirrors the mnemonic/recovery UX).
  const [generated, setGenerated] = useState('');
  const [genCopied, setGenCopied] = useState(false);
  const [error, setError] = useState('');
  const [firstAddr, setFirstAddr] = useState('');
  // Which path reached the passphrase step, so Back returns to the right previous screen.
  const [fromImport, setFromImport] = useState(false);
  // Did the user actually re-enter the two words? Only then may the vault claim a
  // VERIFIED written backup (`mnemonicBackedUpAt`). The import path sets it too —
  // the user supplied the phrase from their own backup, which is the same proof.
  const [backupVerified, setBackupVerified] = useState(false);
  // Enrollment state. `dek` is the transient unlocked Data-Encryption-Key: adding
  // any factor requires it by construction (vault-record.addFactor), and it is
  // held ONLY for the protect/recovery steps and dropped at `done`. It is never
  // persisted or reused for signing. A quick approval session needs its own unlock.
  const [record, setRecord] = useState<VaultRecord | null>(null);
  const [dek, setDek] = useState<CryptoKey | null>(null);
  const [deviceUnlockAvailable, setDeviceUnlockAvailable] = useState(false);
  const [passkeyEnrolled, setPasskeyEnrolled] = useState(false);
  /**
   * A passkey was enrolled onto an ALREADY complete wallet, from `exists`. That
   * path has no next screen to walk to, so this is the only confirmation the
   * ceremony actually landed. Distinct from `passkeyEnrolled`, which is also set
   * by a repair unlock that merely observed an existing one.
   */
  const [passkeyJustAdded, setPasskeyJustAdded] = useState(false);
  // Can this device create a passkey at all? Feature-detect only, never UA-sniff.
  // Gates the passkey option's CTA; when false the phrase option is the only way
  // to create a wallet here, so it must never be hidden behind the passkey one.
  const [passkeySupported, setPasskeySupported] = useState(false);
  useEffect(() => {
    isPlatformAuthenticatorAvailable().then(setPasskeySupported).catch(() => {});
  }, []);
  /**
   * Importing an existing wallet — pasting a seed phrase or private key — is
   * offered in the installed app only.
   *
   * In a browser tab the answer to "I already have a wallet" is Connect, which
   * hands signing to the extension or the wallet app and never asks for the
   * secret. That handoff is a redirect, and a redirect out of an installed PWA
   * does not come back cleanly — which is exactly why the app needs a way to
   * take the key directly, and the web does not. Creating a wallet (passkey or a
   * fresh phrase) is unaffected: it is offered on both surfaces, because nothing
   * is being typed in.
   *
   * Read once at mount rather than per render: display mode does not change
   * within the life of this dialog, and a value that flipped mid-flow would move
   * a control out from under the user.
   */
  const [importAllowed] = useState(isStandalone);
  const [busy, setBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoverySaved, setRecoverySaved] = useState(false);
  const [copied, setCopied] = useState(false);
  // Passkey wallets only: the existing derived mnemonic, held ONLY for the
  // backup step and dropped at `done` (see `finish`). Never persist it in the clear.
  const [backupMnemonic, setBackupMnemonic] = useState('');
  const [mnemonicRevealed, setMnemonicRevealed] = useState(false);
  const [mnemonicCopied, setMnemonicCopied] = useState(false);
  // Erasing is unrecoverable for a passkey wallet, so it takes two taps.
  const [resetArmed, setResetArmed] = useState(false);
  // Held ONLY between the recovery ceremony and the user's confirm — see
  // deriveRecoveredWallet for why nothing is persisted until then.
  const [recovered, setRecovered] = useState<RecoveredWalletMaterial | null>(null);
  const recoveredRef = useRef<RecoveredWalletMaterial | null>(null);
  const [usage, setUsage] = useState<AccountUsage | 'checking'>('checking');
  const usageRun = useRef(0);
  const [unlockPass, setUnlockPass] = useState('');
  const [recoveredAddress, setRecoveredAddress] = useState('');
  const existingAddress = recoveredAddress || (loadManifest()?.activeAddress ?? '');
  // The vault is persisted before the mandatory recovery code is enrolled, so a
  // reload in that window leaves this state — see repairWallet.
  const needsRecoveryCode = !!record && !isPasskeyDerived(record)
    && !hasFactor(record, 'recovery-code');
  /** Something is missing that only an unlock can rebuild (manifest, recovery code). */
  const showUnlockBox = !!record && (!existingAddress || needsRecoveryCode);
  /**
   * This wallet could hold a device passkey and doesn't. Not a defect — `protect`
   * offers "Skip — use my passphrase" — but it used to be irreversible, because
   * onboarding was the only place `addPasskeyFactor` was ever reachable from.
   */
  const canAddPasskey = !!record && passkeySupported && !hasFactor(record, 'webauthn-prf');
  /**
   * Offer the enrollment only once nothing else needs this box. Repair outranks
   * it: a failed `goToRecovery` leaves the wallet on `exists` still missing its
   * mandatory recovery code, and replacing the unlock controls there would strand
   * the retry behind a passkey ceremony the user may not be able to complete.
   */
  const offerAddPasskey = canAddPasskey && !!dek && !showUnlockBox;
  let unlockBoxReason = 'You unlock this wallet with your passphrase. Add your device’s own unlock too, so you don’t type it for every signature — the device decides which (Face ID, Touch ID, fingerprint, or your passcode).';
  if (!record || !existingAddress) {
    unlockBoxReason = 'This device’s wallet list was cleared. Unlock once and we’ll rebuild it — your wallet and its funds are untouched.';
  } else if (needsRecoveryCode) {
    unlockBoxReason = 'Your recovery code was never set up. It’s your backup way into this device’s wallet if your passkey stops working, so unlock once and we’ll finish that now.';
  }
  // Re-render trigger only: assessPassphrase reads the estimator's own module state,
  // so we just need a state change to re-run it once the load resolves OR fails.
  const [, bumpEstimator] = useState(0);
  const warmEstimator = useCallback(() => {
    if (isEstimatorReady()) return;
    loadPassphraseEstimator()
      .catch(() => {}) // failure is surfaced through assessPassphrase's `failed` state
      .finally(() => bumpEstimator((n) => n + 1));
  }, []);

  // True once the probe has answered either way. `entry` waits on it: an
  // existing vault must win over an auto-started create or import.
  const [probed, setProbed] = useState(false);
  const [probeFailed, setProbeFailed] = useState(false);
  useEffect(() => {
    store.load()
      .then((r) => { if (r) { setRecord(r); setStep('exists'); } })
      // A failed probe is not "no wallet" — private mode and blocked upgrades
      // land here too, and treating them as empty offers to overwrite a vault
      // we merely couldn't read.
      .catch(() => {
        setProbeFailed(true);
        setError('Couldn’t read this device’s wallet storage. If you’re in a private window, try a normal one.');
      })
      .finally(() => setProbed(true));
  }, [store]);

  // Closing the modal mid-ceremony is the one exit `dropRecovered` can't cover.
  // Best-effort: the derived mnemonic is a string and can't be wiped the same way.
  useEffect(() => { recoveredRef.current = recovered; }, [recovered]);
  useEffect(() => () => { recoveredRef.current?.prfOutput.fill(0); }, []);

  // Warm the strength estimator as soon as onboarding opens — its dictionaries are a
  // separate lazy chunk, so this fetches them off the modal shell while the user is
  // still on the mnemonic/import steps, and the passphrase meter is live on arrival.
  useEffect(() => { warmEstimator(); }, [warmEstimator]);

  const startCreate = useCallback(() => {
    // Or a failed passkey attempt's error follows the user here and blames the
    // phrase path for it.
    setError('');
    const m = generateMnemonic(12);
    setMnemonic(m);
    // No key material rides on these indices, but this file must not carry a
    // Math.random anyone could copy into somewhere that does.
    const [ra, rb] = crypto.getRandomValues(new Uint32Array(2));
    const a = ra % 12;
    let b = rb % 12;
    if (b === a) b = (b + 1) % 12;
    setVerifyIdx([Math.min(a, b), Math.max(a, b)]);
    setVerifyIn(['', '']);
    setStep('create-show');
  }, []);

  // Recommended path: fill both fields with a fresh strong passphrase and reveal it
  // so the user can write it down. Manual typing (below) clears the reveal.
  const handleGenerate = useCallback(() => {
    const g = generatePassphrase();
    setPass(g);
    setPass2(g);
    setGenerated(g);
    setGenCopied(false);
    setError('');
  }, []);

  const importedOk = isValidMnemonic(importText);
  const passInfo = assessPassphrase(pass);
  const passesMatch = pass.length > 0 && pass === pass2;
  const progress = STEP_PROGRESS[step] ?? 0;
  // Back-nav target per step (null = no back: root, terminal, or in-flight). passphrase
  // returns to whichever path led here. A saved device wallet can return to its caller.
  // recover-confirm keeps its back only while nothing is saved: once the commit lands
  // the vault exists, and `choose` would reject every action it offers.
  const canBackOut = step === 'recover-confirm' && recovered !== null;
  let backTarget: Step | null = null;
  if (step === 'create-show' || step === 'import-enter' || canBackOut) backTarget = 'choose';
  else if (step === 'create-verify') backTarget = 'create-show';
  else if (step === 'passphrase') backTarget = fromImport ? 'import-enter' : 'create-verify';
  // With an `entry`, `choose` was never shown — the caller's options were the
  // previous screen, so Back from the first step returns there. The passkey
  // fallback (`choose` after a failed auto-ceremony) gets the same exit.
  const backsOut = !!entry && !!onCancel
    && (backTarget === 'choose'
      || (step === 'choose' && (entry === 'passkey' || entry === 'restore'))
      || (step === 'exists' && !busy && !resetArmed));
  if (backsOut) backTarget = 'choose';

  let importMsg = 'Your phrase is checked locally on this device.';
  if (importText.length > 0) {
    importMsg = importedOk ? '✓ Valid recovery phrase' : '✗ Not a valid recovery phrase (check spelling / word count)';
  }

  const verifyOk = (() => {
    const words = mnemonic.split(' ');
    return normalizeMnemonic(verifyIn[0]) === words[verifyIdx[0]]
      && normalizeMnemonic(verifyIn[1]) === words[verifyIdx[1]];
  })();

  // Inline per-word validation for the backup-confirm step: green border when the typed
  // word matches, red when it doesn't, neutral while empty. Border-only (validity signal) so
  // it doesn't fight the shared input's focus ring; cn() lets it override the base border token.
  const wordBorder = (n: number): string => {
    if (verifyIn[n].length === 0) return '';
    const words = mnemonic.split(' ');
    return normalizeMnemonic(verifyIn[n]) === words[verifyIdx[n]]
      ? 'border-emerald-500/70'
      : 'border-rose-500/70';
  };

  const doCreate = useCallback(async () => {
    setError('');
    setStep('creating');
    try {
      // Select the phrase by the path that led here (fromImport), NOT `step` — by the time
      // Create is pressed `step` is 'passphrase', so keying off it always took the create
      // branch and made the import path fail with "Invalid mnemonic".
      const phrase = normalizeMnemonic(fromImport ? importText : mnemonic);
      const now = Date.now();
      const created = await importWalletWithDek(store, { mnemonic: phrase, passphrase: pass, now });
      // Only claim a VERIFIED written backup when one actually happened: the
      // create path re-entered two random words, or the import path supplied the
      // phrase from the user's own existing backup. If the confirm step was
      // skipped, the flag stays null — IndexedDB is evictable and this is the only
      // durable evidence the seed exists off-device, so recording it
      // optimistically would be a lie the app later relies on.
      const backed = backupVerified || fromImport
        ? await recordMnemonicBackedUp(store, created.record, now)
        : created.record;
      const { address } = deriveAccount(phrase, 0);
      // Cleartext manifest — public addresses only. This is what lets
      // `AeSdkProvider.makeSigner` recognise the account as an inline one and
      // install the in-page signer for it.
      saveManifest(manifestForFirstAccount(address));
      setRecord(backed);
      setDek(created.dek);
      setFirstAddr(address);
      // Feature-detect only, never UA-sniff: this boolean says "some
      // user-verifying platform authenticator exists", NOT which sensor it is.
      setDeviceUnlockAvailable(await isPlatformAuthenticatorAvailable());
      setStep('protect');
    } catch (e) {
      setError((e as Error).message);
      setStep('passphrase');
    }
  }, [store, importText, mnemonic, pass, fromImport, backupVerified]);

  /**
   * Generate the MANDATORY recovery code and enroll it as a factor. It is the
   * only unlock that survives a forgotten passphrase AND an Apple PRF rekey, so
   * onboarding cannot reach `done` without it. It does NOT survive losing the
   * device — the record it unlocks lives only here (recovery.ts).
   *
   * Takes the DEK as an argument (defaulting to state) because the passkey-create
   * path calls this in the same tick it obtains the DEK, before the `setDek`
   * re-render has landed — reading state there would see `null` and silently skip
   * the enrollment, leaving a wallet with no recovery factor.
   */
  const goToRecovery = useCallback(async (current: VaultRecord, withDek?: CryptoKey) => {
    const key = withDek ?? dek;
    if (!key) return;
    setError('');
    setBusy(true);
    try {
      const added = await addRecoveryCodeFactor(store, current, key, Date.now());
      setRecord(added.record);
      setRecoveryCode(added.code);
      setStep('recovery');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [store, dek]);

  /**
   * Passkey wallets: offer the already-derived mnemonic as an optional backup.
   * It restores every account derived from this phrase, without the passkey.
   * Keep it transient and hidden until explicitly revealed; do not generate a
   * new phrase or substitute a single-account private key.
   */
  const goToMnemonicBackup = useCallback((seed: string) => {
    setError('');
    setBackupMnemonic(seed);
    setMnemonicRevealed(false);
    setMnemonicCopied(false);
    setStep('passkey-mnemonic');
  }, []);

  /**
   * Repair a valid-but-incomplete vault, by unlocking once.
   *
   * Two things go missing independently. `saveManifest` is best-effort and
   * localStorage can be cleared while IndexedDB survives, so the cleartext
   * manifest can be gone — leaving the `exists` screen no address to select. And
   * every path persists the vault BEFORE the mandatory recovery code is enrolled,
   * so a reload in that window leaves a wallet without one; on a passkey wallet
   * that code is the only factor surviving a lost passkey or an Apple PRF rekey.
   *
   * One unlock covers both: the seed re-derives index 0 for the manifest, the DEK
   * enrolls the code. It also enrolls a LATER device passkey — onboarding's
   * `protect` step is skippable, and until this it was the only place a passkey
   * could ever be added, so "Skip — use my passphrase" was a permanent choice.
   */
  const repairWallet = useCallback(async (usePasskey: boolean) => {
    if (!record) return;
    setError('');
    setBusy(true);
    try {
      const provider = usePasskey ? passkeyUnlockProvider() : passphraseUnlockProvider(unlockPass);
      const { factorId, kek } = await provider(record);
      const { mnemonic: seed, dek: unlocked } = await unlockVault(record, factorId, kek);
      const { address } = deriveAccount(seed, 0);
      saveManifest(manifestForFirstAccount(address));
      setUnlockPass('');
      setRecoveredAddress(address);
      // `done` reads both. Without them "Open wallet" hands the caller an empty
      // address and silently does nothing.
      setFirstAddr(address);
      setPasskeyEnrolled(hasFactor(record, 'webauthn-prf'));
      // Hold the DEK only where a later step spends it — the mandatory recovery
      // code, or a device passkey this wallet never got. Everywhere else it dies
      // with the unlock, which is the shortest lifetime this screen can give it.
      const missingCode = !isPasskeyDerived(record) && !hasFactor(record, 'recovery-code');
      if (missingCode || (passkeySupported && !hasFactor(record, 'webauthn-prf'))) {
        setDek(unlocked);
      }
      if (missingCode) await goToRecovery(record, unlocked);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [record, unlockPass, passkeySupported, goToRecovery]);

  /**
   * DEVICE-GATED. Enroll a platform passkey and use its PRF output as a second
   * KEK for the same DEK. The OS decides which verification it shows — Face ID,
   * Touch ID, fingerprint or the device passcode — and the web platform gives us
   * no way to know or choose which, so the copy must never promise a named one.
   *
   * Reached from `protect` during onboarding AND from `exists` afterwards, so it
   * must not assume the recovery code is still ahead of it: on an already
   * complete wallet there is no next step to walk to.
   */
  const enrollDeviceUnlock = useCallback(async () => {
    if (!record || !dek) return;
    setError('');
    setBusy(true);
    try {
      const updated = await addPasskeyFactor(store, record, dek, {
        userId: crypto.getRandomValues(new Uint8Array(16)),
        // Shown in the OS passkey picker. The account address is public data —
        // never put anything else identifying here.
        userName: firstAddr,
        label: 'This device',
        now: Date.now(),
      });
      setRecord(updated);
      setPasskeyEnrolled(true);
      if (hasFactor(updated, 'recovery-code')) {
        // Enrolled onto a complete wallet (the `exists` screen). Nothing follows,
        // so drop the DEK here rather than carrying it to a step this path never
        // reaches — and say it landed, since the screen does not change.
        setPasskeyJustAdded(true);
        setDek(null);
        setBusy(false);
        return;
      }
      await goToRecovery(updated);
    } catch (e) {
      // Not fatal: the passphrase factor still protects the wallet, and this
      // device may simply not support PRF. Say so and let the user continue.
      setError(`Couldn’t set up device unlock: ${(e as Error).message}`);
      setBusy(false);
    }
  }, [store, record, dek, firstAddr, goToRecovery]);

  /**
   * DEVICE-GATED. The "Use a passkey" create path, offered on every surface: one
   * passkey ceremony produces the wallet. Its existing BIP39 mnemonic is then
   * offered as an optional backup, hidden until revealed. The phrase can restore
   * the wallet independently of the passkey; no recovery-code factor is added.
   */
  const createWithPasskey = useCallback(async () => {
    setError('');
    setStep('creating');
    try {
      const now = Date.now();
      const created = await createWalletFromPasskey(store, { userName: 'Superhero wallet', now });
      const { address } = deriveAccount(created.mnemonic, 0);
      saveManifest(manifestForFirstAccount(address));
      setRecord(created.record);
      setDek(created.dek);
      setFirstAddr(address);
      setPasskeyEnrolled(true);
      setDeviceUnlockAvailable(true);
      // Straight to the wallet backup step: the passkey already IS the unlock, so the
      // `protect` step (which offers to add one) has nothing left to ask, and
      // no recovery code is needed — the passkey re-derives the wallet.
      goToMnemonicBackup(created.mnemonic);
    } catch (e) {
      // An RP ID / origin mismatch fails as a SecurityError BEFORE any OS UI
      // appears, so "nothing happened when I tapped" is the symptom. Say which
      // domain the build expects instead of echoing an opaque platform string
      // (see README: VITE_WEBAUTHN_RP_ID).
      const name = e instanceof DOMException ? e.name : '';
      setError(name === 'SecurityError'
        ? `Passkeys aren’t available on this domain (this build expects ${RP_ID}). Use a recovery phrase instead.`
        : (e as Error).message);
      setStep('choose');
    }
  }, [store, goToMnemonicBackup]);

  // Take the path the caller chose, once — only from a fresh `choose`, so an
  // existing vault (`exists`) and a failed ceremony that fell back to `choose`
  // are both left alone. The passkey ceremony needs the user's activation from
  // the tap that opened this flow; the chunk is preloaded by the card so the
  // mount lands well inside that window, and on failure the fallback screen
  // below keeps a real button to tap.
  const entryTakenRef = useRef(false);
  useEffect(() => {
    if (!entry || entry === 'restore' || !probed || step !== 'choose' || entryTakenRef.current) return;
    entryTakenRef.current = true;
    if (entry === 'import') {
      setError('');
      setImportText('');
      setStep('import-enter');
    } else if (entry === 'phrase') {
      startCreate();
    } else {
      createWithPasskey();
    }
  }, [entry, probed, step, createWithPasskey, startCreate]);

  /** DEVICE-GATED. Recovery ceremony → show the derived address; persists nothing. */
  const startRecover = useCallback(async () => {
    setError('');
    setBusy(true);
    try {
      const material = await deriveRecoveredWallet(store);
      setRecovered(material);
      setUsage('checking');
      setStep('recover-confirm');
      // Fire-and-forget: the check is advisory and must never gate the screen. Tagged
      // so an abandoned ceremony's slow answer can't land as a verdict on the next
      // ceremony's address.
      usageRun.current += 1;
      const run = usageRun.current;
      checkAccountUsage(material.address)
        .then((u) => { if (run === usageRun.current) setUsage(u); });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      setError(name === 'SecurityError'
        ? `Passkeys aren’t available on this domain (this build expects ${RP_ID}).`
        : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [store]);

  /** Drop the held recovery material without committing (back-out path). */
  const dropRecovered = useCallback(() => {
    recovered?.prfOutput.fill(0);
    setRecovered(null);
  }, [recovered]);

  const confirmRecover = useCallback(async () => {
    setError('');
    setBusy(true);
    try {
      if (!recovered) {
        // The commit already landed on an attempt that failed at the
        // recovery-code step — retry just that, or committing again would hit
        // "a vault already exists" (the same trap the `creating` retry avoids).
        if (record && dek) await goToRecovery(record, dek);
        return;
      }
      const committed = await commitRecoveredWallet(store, recovered, Date.now());
      saveManifest(manifestForFirstAccount(recovered.address));
      setRecord(committed.record);
      setDek(committed.dek);
      setFirstAddr(recovered.address);
      setPasskeyEnrolled(true);
      setDeviceUnlockAvailable(true);
      const seed = recovered.mnemonic;
      dropRecovered();
      goToMnemonicBackup(seed);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [store, recovered, record, dek, goToRecovery, goToMnemonicBackup, dropRecovered]);

  /**
   * Enrollment is complete. Drop every transient secret this component held —
   * the unlocked DEK, the mnemonic, the passphrase, the recovery code — so the
   * only place they exist afterwards is the encrypted vault (and, for the
   * mnemonic and recovery code, wherever the user wrote them down). The `done`
   * screen needs none of them. R-05's caveat still applies: dropping a JS string
   * reference is not zeroization.
   */
  const finish = useCallback(() => {
    setDek(null);
    setMnemonic('');
    setImportText('');
    setPass('');
    setPass2('');
    setGenerated('');
    setRecoveryCode('');
    setBackupMnemonic('');
    setMnemonicRevealed(false);
    setMnemonicCopied(false);
    setStep('done');
    // A new wallet vault now exists on this device (passkey, new phrase or import).
    track('wallet_created');
  }, []);

  /** Plaintext phrase export, built only for an explicit download/share action. */
  const backupFile = useCallback(() => new File([
    'Superhero wallet recovery phrase backup\n\n',
    `Address: ${firstAddr}\n`,
    `Recovery phrase: ${backupMnemonic}\n\n`,
    'Keep all 12 words in this exact order. To restore this wallet without the passkey,\n',
    'open Superhero Wallet (iOS or Android), choose Import wallet, and enter the recovery phrase.\n\n',
    'Anyone with these words can access your wallet and all its derived accounts. Never share them.\n',
  ], `superhero-wallet-${firstAddr.slice(0, 10) || 'backup'}.txt`, { type: 'text/plain' }), [firstAddr, backupMnemonic]);

  const downloadBackup = useCallback(() => {
    const url = URL.createObjectURL(backupFile());
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFile().name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [backupFile]);

  /** Native share sheet (save to Files, AirDrop to yourself…). Hidden where unsupported. */
  const canShareFile = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'
    && (() => { try { return navigator.canShare({ files: [new File([''], 'x.txt', { type: 'text/plain' })] }); } catch { return false; } })();
  const shareBackup = useCallback(async () => {
    try {
      await navigator.share({ files: [backupFile()], title: 'Superhero wallet backup' });
      finish();
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') setError('Couldn’t share — download the backup file instead.');
    }
  }, [backupFile, finish]);

  // Focus the step's primary field on entry — programmatic (callback ref), matching the
  // app's own pattern and avoiding the jsx-a11y/no-autofocus DOM attribute. Fires on each
  // step's keyed remount; called with null on unmount (no-op).
  const focusOnMount = useCallback((el: HTMLInputElement | HTMLTextAreaElement | null) => {
    el?.focus();
  }, []);

  // Shared field styling on the dark overlay: DS Input/Textarea tokens + a 44px tap target
  // and a faint muted fill so fields stay legible on the glass card.
  const field = 'min-h-[44px] bg-muted/40';

  const overlay = (
    // Focused full-screen takeover: covers the app header, bottom tabs, and the
    // app-wide Install-App prompt so a secret-phrase / passphrase step is private
    // and native-feeling. Safe-area padding for the notch / home indicator.
    //
    // A Radix `Dialog`, not a bare `createPortal`, for the same reason
    // WalletSignPrompt is one: onboarding is routinely opened FROM a modal —
    // PasskeyConnectCard renders it inside ConnectWalletModal / OnboardingModal,
    // which are ModalProvider Radix dialogs. Radix does four things to
    // everything outside the topmost modal's content: `pointer-events: none` on
    // <body>, a trapped focus scope, `aria-hidden` on siblings, and a scroll
    // lock. An overlay portalled to <body> as a mere sibling is subject to all
    // four — it paints on top (z-[1200] > z-[2002] is irrelevant) while being
    // completely dead to taps, typing and scrolling. That is the reported
    // "passkey login is behind the popup UI on mobile". Joining the same layer
    // stack as a member above the sheet is what makes it own the pointer, the
    // focus and the scroll.
    <Dialog.Root
      open
      modal
      // Dismissal is the flow's own Back/Cancel affordances, never a stray
      // outside tap: this covers the viewport and a half-finished vault must not
      // be abandoned by accident.
      onOpenChange={() => {}}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ui-page fixed inset-0 z-[2050] bg-background" />
        <Dialog.Content
          // Above ModalProvider's dialogs (z-[2001]/z-[2002]) because it is
          // launched from inside one, and below WalletSignPrompt (z-[2100]),
          // which must stay the topmost surface whenever a signature is pending.
          className="ui-page wallet-setup fixed inset-0 z-[2050] bg-background text-foreground overflow-y-auto touch-manipulation outline-none"
          // Each step supplies its own visible copy; the layer's description is
          // not a separate element.
          aria-describedby={undefined}
          style={{
            paddingTop: 'env(safe-area-inset-top, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            // Native-feel: kill the iOS grey tap flash, stop the rubber-band/pull-to-refresh that
            // reveals the page behind, and (touch-manipulation) drop the 300ms double-tap delay.
            WebkitTapHighlightColor: 'transparent',
            overscrollBehavior: 'contain',
          }}
          // Escape must not silently discard a partially-enrolled wallet.
          onEscapeKeyDown={(e) => e.preventDefault()}
          // There is no "outside": this covers the viewport. Anything Radix would
          // read as an outside interaction is a stray event from the sheet
          // underneath.
          onInteractOutside={(e) => e.preventDefault()}
          // Let the launching sheet's own focus scope decide where focus lands
          // once onboarding goes away.
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {/* Radix requires a title for screen readers; each step renders its own
              visible <h2>, so this is the stable accessible name for the layer. */}
          <Dialog.Title className="absolute w-px h-px p-0 -m-px overflow-hidden whitespace-nowrap border-0" style={{ clip: 'rect(0, 0, 0, 0)' }}>
            Set up your wallet
          </Dialog.Title>
          <div className="wallet-setup-stage" data-step={step} lang="en" dir="ltr">
            <div className="wallet-setup-inner">
              <div className="wallet-setup-banner" aria-hidden="true">
                <img src="/manifesto/wallet.webp" alt="" />
                <span>
                  {step === 'done' && 'All set.'}
                  {step === 'exists' && 'Welcome back.'}
                  {step !== 'exists' && step !== 'done' && 'Wallet setup.'}
                </span>
              </div>
              {/* Persistent Back nav — native multi-step affordance. Sibling of the keyed
            card so it doesn't remount; hidden on root/terminal/in-flight steps. Clears
            any error on the way back. */}
              {backTarget && (
              <Button
                type="button"
                variant="ghost"
                aria-label="Go back"
                disabled={busy}
                onClick={() => {
                  setError('');
                  // Backing out of the recovery confirm must drop the derived
                  // seed material — nothing was persisted, nothing may linger.
                  if (step === 'recover-confirm') dropRecovered();
                  if (backsOut) { onCancel?.(); return; }
                  setStep(backTarget as Step);
                }}
                className="wallet-setup-back gap-1"
              >
                <ChevronLeft className="h-4 w-4" />
                Back
              </Button>
              )}
              {/* Persistent stepper progress bar — sits above the card and animates its
            width across steps (DESIGN-03). Sibling of the keyed card so it doesn't
            remount, giving a smooth fill instead of a jump. */}
              {progress > 0 && (
              <div className="wallet-setup-progress" role="progressbar" aria-label="Wallet setup" aria-valuenow={Math.round(progress * 100)}>
                <div
                  className="h-full transition-[width] duration-300 ease-out"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
              )}
              {/* Keyed on `step` so each step remounts and replays the sheet-rise entrance —
            the app's own motion primitives (animate-in/fade/slide, matching dialog.tsx). */}
              <div key={step} className="wallet-setup-content animate-in fade-in-0 duration-200 ease-out">
                {step === 'exists' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={Wallet} />
                  <h2 className={heading}>
                    {needsRecoveryCode ? 'Finish setting up your wallet' : 'Your wallet is ready'}
                  </h2>
                  <p className={description}>
                    {needsRecoveryCode
                      ? 'This device already has your wallet, but setup never finished.'
                      : 'Your wallet is on this device. By default, you confirm each transaction.'}
                  </p>
                  <ErrorNote error={error} />
                  {/* Repair comes first when something is missing: it is the action we
                      want taken, and with no manifest Continue is dead anyway. The
                      same box offers a LATE device passkey, because it already owns
                      the one unlock enrolling one needs — and `protect` is skippable,
                      so without this a passphrase-only wallet could never gain one. */}
                  {(showUnlockBox || canAddPasskey) && (
                    <div className="mb-3 rounded-lg border border-border bg-muted/40 p-3">
                      <p className="mb-3 text-xs text-muted-foreground">
                        {unlockBoxReason}
                      </p>
                      {/* Already unlocked and only the passkey is missing: spend the
                          unlock we have rather than asking for a second one. */}
                      {offerAddPasskey ? (
                        <PrimaryButton disabled={busy} onClick={enrollDeviceUnlock}>
                          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                          Set up device unlock
                        </PrimaryButton>
                      ) : (
                        <>
                          {record && hasFactor(record, 'webauthn-prf') && (
                            <PrimaryButton
                              className="mb-2"
                              disabled={busy}
                              onClick={() => repairWallet(true)}
                            >
                              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                              Unlock with this device
                            </PrimaryButton>
                          )}
                          {record && hasFactor(record, 'passphrase') && (
                            <>
                              <Input
                                className={cn(field, 'mb-2')}
                                type="password"
                                value={unlockPass}
                                placeholder="passphrase"
                                autoComplete="current-password"
                                autoCapitalize="none"
                                onChange={(e) => setUnlockPass(e.target.value)}
                              />
                              <AeButton
                                variant="ghost"
                                fullWidth
                                disabled={busy || unlockPass.length === 0}
                                onClick={() => repairWallet(false)}
                              >
                                Unlock with passphrase
                              </AeButton>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {passkeyJustAdded && (
                    <p className="mb-3 flex items-center gap-2 text-xs text-emerald-400">
                      <CircleCheck className="h-4 w-4 shrink-0" />
                      Device unlock is set up. Your passphrase still works.
                    </p>
                  )}
                  {existingAddress && (
                    <QuickApprovalSettings
                      key={existingAddress}
                      address={existingAddress}
                      onboarding
                    />
                  )}
                  {/* Demoted for a missing code, never blocked on it: the wallet works, and
                      refusing access to funds over a backup gap is the worse failure. `busy`
                      is a different matter — leaving mid-enrollment lets the code land in the
                      vault unseen, and `hasFactor` would then never offer it again. */}
                  <AeButton
                    variant={needsRecoveryCode ? 'ghost' : 'primary'}
                    fullWidth
                    className={cn(!needsRecoveryCode && WALLET_CTA, 'mb-3')}
                    disabled={!existingAddress || busy}
                    onClick={() => {
                      if (record && existingAddress) onComplete?.(record, existingAddress);
                    }}
                  >
                    Continue with this wallet
                  </AeButton>
                  {resetArmed ? (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                      <p className="mb-3 text-xs text-rose-300">
                        This erases the wallet stored on this device. Your recovery code
                        cannot bring it back — it only unlocks what is stored here. Unless you
                        wrote down your recovery phrase, the funds in it are gone
                        for good. Superhero cannot restore it.
                      </p>
                      <div className="flex gap-2">
                        <AeButton variant="ghost" fullWidth onClick={() => setResetArmed(false)}>
                          Keep my wallet
                        </AeButton>
                        <AeButton
                          variant="ghost"
                          fullWidth
                          // Racing an in-flight repair: store.clear() landing before the
                          // enrollment's store.save() resurrects the vault it just erased.
                          disabled={busy}
                          className="border-rose-500/30 text-rose-300 hover:bg-rose-500/10 hover:text-rose-200"
                          // Clear BOTH halves: leaving the cleartext manifest behind
                          // would leave `makeSigner` installing an inline signer for an
                          // address whose vault no longer exists.
                          onClick={() => {
                            store.clear()
                              .then(() => {
                                clearManifest();
                                setRecord(null);
                                setResetArmed(false);
                                setError('');
                                setStep('choose');
                              })
                              .catch((e) => setError(`Couldn’t clear the wallet: ${(e as Error).message}`));
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                          Erase it
                        </AeButton>
                      </div>
                    </div>
                  ) : (
                    <AeButton
                      variant="ghost"
                      fullWidth
                      disabled={busy}
                      onClick={() => setResetArmed(true)}
                    >
                      Erase this device&apos;s wallet
                    </AeButton>
                  )}
                </AeCard>
                )}

                {step === 'choose' && entry === 'restore' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={Fingerprint} />
                  <h2 className={heading}>Restore with a passkey</h2>
                  <p className={description}>
                    Choose the same passkey you used to create your Superhero wallet.
                    Next, check the wallet address before you save it on this device.
                  </p>
                  <ErrorNote error={error} />
                  <PrimaryButton disabled={!probed || probeFailed || busy} onClick={startRecover}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint size={18} />}
                    Find my wallet
                  </PrimaryButton>
                </AeCard>
                )}

                {step === 'choose' && entry !== 'restore' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={ShieldCheck} />
                  <h2 className={heading}>Set up your wallet</h2>
                  <p className={description}>
                    Choose how to unlock your wallet. Your keys stay encrypted on this device.
                  </p>

                  <ErrorNote error={error} />

                  {/* Two ways to create, offered side by side on EVERY surface —
                      installed app and browser tab alike. They differ only in where
                      the seed comes from, not in what you end up with: both produce
                      a standard BIP39 wallet on the same derivation path. Passkey is
                      listed first because it is the one most people should take, but
                      the phrase is a peer option, not a fallback buried behind it. */}
                  <OptionCard
                    icon={Fingerprint}
                    title="Use a passkey"
                    recommended
                    disabled={!passkeySupported}
                    body={passkeySupported
                      ? 'Use your face, fingerprint or PIN. Your recovery phrase is derived from the passkey, so keep a backup. Some passkeys only work on one device.'
                      : 'This device or browser can’t create a passkey. Use a recovery phrase instead.'}
                    cta="Continue with passkey"
                    onClick={createWithPasskey}
                  />

                  {/* Also offered under a passkey `entry`, where this screen is the
                      fallback after a failed ceremony: the error above tells the
                      user to use a recovery phrase instead, and the modal behind
                      this flow has no phrase option of its own. */}
                  <OptionCard
                    icon={KeyRound}
                    title="Use a recovery phrase"
                    body="Twelve words you write down and keep yourself. Works on any device, with or without biometrics."
                    cta="Create with a phrase"
                    onClick={startCreate}
                  />
                  {importAllowed && entry !== 'passkey' && (
                    <AeButton variant="ghost" fullWidth onClick={() => { setError(''); setImportText(''); setStep('import-enter'); }}>Import an existing wallet</AeButton>
                  )}
                  {passkeySupported && (
                    <AeButton variant="ghost" fullWidth disabled={busy} onClick={startRecover}>
                      Restore a wallet you created with a passkey
                    </AeButton>
                  )}
                </AeCard>
                )}

                {step === 'recover-confirm' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={recovered ? KeyRound : CircleAlert} />
                  <h2 className={heading}>
                    {recovered ? 'Is this your wallet?' : 'Almost there — one step left'}
                  </h2>
                  <p className={description}>
                    {recovered
                      ? 'Check that you recognize this address. Nothing is saved until you confirm.'
                      : 'Your wallet was restored and saved. Setting up your recovery code didn’t finish, so let’s try that again.'}
                  </p>
                  {/* Address and activity only while the material is still held: after
                      the commit `recovered` is null, and both would be describing a
                      wallet this screen no longer has in hand. */}
                  {recovered && (
                    <>
                      <p className="mb-3 break-all rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">
                        {recovered.address}
                      </p>
                      {usage === 'checking' && (
                        <p className="mb-3 text-xs text-muted-foreground">Checking on-chain activity…</p>
                      )}
                      {usage === 'used' && (
                        <p className="mb-3 text-xs text-emerald-400">
                          This account has on-chain activity — it looks like a restore.
                        </p>
                      )}
                      {usage === 'unknown' && (
                        <p className="mb-3 text-xs text-muted-foreground">
                          Couldn&apos;t check on-chain activity right now.
                        </p>
                      )}
                      {usage === 'pristine' && (
                        <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                          This account has no on-chain activity — it looks like a new wallet
                          rather than a restored one. If you created your wallet with a recovery
                          phrase,
                          {' '}
                          {importAllowed
                            ? 'go back and use Import instead.'
                            : 'open it in the installed app or connect your wallet instead.'}
                        </div>
                      )}
                    </>
                  )}
                  <ErrorNote error={error} />
                  <PrimaryButton disabled={busy} onClick={confirmRecover}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {recovered ? 'This is my wallet — restore it' : 'Try again'}
                  </PrimaryButton>
                </AeCard>
                )}

                {step === 'create-show' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={KeyRound} />
                  <h2 className={heading}>Write down your recovery phrase</h2>
                  <p className="text-sm text-amber-300/90 mb-4">
                    These 12 words are the only way to recover your wallet. Write them on paper,
                    in order. Never share them or store them digitally.
                  </p>
                  <div className="wallet-setup-words grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
                    {mnemonic.split(' ').map((w, i) => (
                      <div key={w + String(i)} className="px-2 py-2 rounded-lg bg-muted/60 border border-border text-sm">
                        <span className="text-muted-foreground mr-1">{i + 1}</span>
                        {w}
                      </div>
                    ))}
                  </div>
                  <PrimaryButton onClick={() => setStep('create-verify')}>I&apos;ve written them down</PrimaryButton>
                </AeCard>
                )}

                {step === 'create-verify' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={CircleCheck} />
                  <h2 className={heading}>Confirm your backup</h2>
                  <p className={description}>Type the requested words to confirm you saved them.</p>
                  {[0, 1].map((n) => (
                    <div key={verifyIdx[n]} className="mb-3">
                      <label className="block text-xs text-muted-foreground mb-1" htmlFor={`vw${n}`}>{`Word #${verifyIdx[n] + 1}`}</label>
                      <Input
                        id={`vw${n}`}
                        className={cn(field, wordBorder(n))}
                        autoComplete="off"
                        value={verifyIn[n]}
                        ref={n === 0 ? focusOnMount : undefined}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        onChange={(e) => setVerifyIn(
                          (prev) => (
                            n === 0 ? [e.target.value, prev[1]] : [prev[0], e.target.value]
                          ),
                        )}
                      />
                    </div>
                  ))}
                  <PrimaryButton className="mt-2" disabled={!verifyOk} onClick={() => { setBackupVerified(true); setFromImport(false); setStep('passphrase'); }}>
                    {!verifyOk && verifyIn.every(Boolean) ? 'Words don’t match yet' : 'Continue'}
                  </PrimaryButton>
                  {/* Skippable on purpose: a hard gate here teaches people to
                      screenshot the phrase to get past it, and it strands anyone who
                      wrote it down correctly but mistypes under pressure. Skipping is
                      allowed but NOT silent — it does not set `mnemonicBackedUpAt`, so
                      the vault honestly records that no verified backup exists and the
                      app can keep nagging until one does. */}
                  <AeButton
                    variant="ghost"
                    fullWidth
                    className="mt-2 text-muted-foreground"
                    onClick={() => { setBackupVerified(false); setFromImport(false); setStep('passphrase'); }}
                  >
                    Skip — I’ll confirm later
                  </AeButton>
                </AeCard>
                )}

                {step === 'import-enter' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={Download} />
                  <h2 className={heading}>Import your wallet</h2>
                  <p className={description}>
                    Enter your 12- or 24-word recovery phrase, separated by spaces.
                  </p>
                  <Textarea
                    className={cn(field, 'font-mono mb-2')}
                    aria-label="Recovery phrase"
                    autoComplete="off"
                    rows={3}
                    value={importText}
                    ref={focusOnMount}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="word1 word2 word3 …"
                    onChange={(e) => setImportText(e.target.value)}
                  />
                  <p className={`text-xs mb-4 ${fieldClass(importText.length === 0, importedOk)}`}>
                    {importMsg}
                  </p>
                  <PrimaryButton disabled={!importedOk} onClick={() => { setBackupVerified(true); setFromImport(true); setStep('passphrase'); }}>Continue</PrimaryButton>
                </AeCard>
                )}

                {step === 'passphrase' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={Lock} />
                  <h2 className={heading}>Set a passphrase</h2>
                  <p className={description}>
                    A passphrase is the password for this wallet on this device. Use it to approve
                    transactions. Keep it separate from your recovery words.
                  </p>
                  {/* Recommended path first: the default action produces a strong secret. */}
                  <PrimaryButton className="mb-3" onClick={handleGenerate}>
                    <Sparkles className="h-4 w-4" />
                    Generate a strong passphrase
                  </PrimaryButton>
                  {generated && (
                  <div className="mb-3">
                    <p className="rounded-xl border border-border bg-muted/60 px-3 py-3 font-mono text-sm break-all text-center text-foreground mb-2">
                      {generated}
                    </p>
                    <div className="flex items-center gap-2">
                      <AeButton
                        variant="ghost"
                        className="flex-1"
                        onClick={() => {
                          navigator.clipboard?.writeText(generated)
                            .then(() => setGenCopied(true))
                            .catch(() => setError('Couldn’t copy — write the passphrase down instead.'));
                        }}
                      >
                        {genCopied ? <CircleCheck className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                        {genCopied ? 'Copied' : 'Copy'}
                      </AeButton>
                    </div>
                    <p className="mt-2 text-xs text-amber-300/90">
                      Write this down and keep it safe. It unlocks your wallet and lets you sign
                      transactions. Never store it digitally.
                    </p>
                  </div>
                  )}
                  <div className="my-3 flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="h-px flex-1 bg-border" />
                    or set your own
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  <Input className={cn(field, 'mb-2')} type="password" value={pass} aria-label="Passphrase" placeholder="passphrase" ref={focusOnMount} autoComplete="new-password" autoCapitalize="none" onChange={(e) => { setPass(e.target.value); setGenerated(''); }} />
                  {pass.length > 0 && !passInfo.failed && (
                  <StrengthMeter score={passInfo.score} pending={passInfo.pending} />
                  )}
                  {passInfo.failed ? (
                    <p className="text-xs mb-3 text-amber-500">
                      {passInfo.message}
                      {' '}
                      <button type="button" className="underline" onClick={warmEstimator}>Retry</button>
                    </p>
                  ) : (
                    <p className={`text-xs mb-3 ${passInfo.pending ? 'text-muted-foreground' : fieldClass(pass.length === 0, passInfo.ok)}`}>{pass.length === 0 ? 'Use several random words — not a short PIN or a common password.' : passInfo.message}</p>
                  )}
                  <Input className={cn(field, 'mb-2')} type="password" value={pass2} aria-label="Confirm passphrase" placeholder="confirm passphrase" autoComplete="new-password" autoCapitalize="none" onChange={(e) => setPass2(e.target.value)} />
                  {pass2.length > 0 && !passesMatch && <p className="text-xs text-rose-400 mb-3">Passphrases don&apos;t match.</p>}
                  <ErrorNote error={error} />
                  <PrimaryButton className="mt-2" disabled={!(passInfo.ok && passesMatch)} onClick={doCreate}>Create wallet</PrimaryButton>
                </AeCard>
                )}

                {step === 'creating' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={error ? CircleAlert : Loader2} spin={!error} />
                  <h2 className={heading}>
                    {error ? 'Almost there — one step left' : 'Encrypting your wallet…'}
                  </h2>
                  <p className="text-sm text-muted-foreground mb-4">
                    {error
                      ? 'Your wallet was created and saved. Setting up your recovery code didn’t finish, so let’s try that again.'
                      : 'Keep this screen open while your device protects your wallet.'}
                  </p>
                  {/* Retried in place rather than sending the user back to `choose`:
                      the vault is already persisted, so a retry there would hit
                      "a vault already exists on this device" and dead-end again. */}
                  <ErrorNote error={error} />
                  {error && record && dek && (
                    <PrimaryButton disabled={busy} onClick={() => goToRecovery(record, dek)}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Try again
                    </PrimaryButton>
                  )}
                </AeCard>
                )}

                {step === 'protect' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={Fingerprint} />
                  <h2 className={heading}>Unlock with this device</h2>
                  <p className={description}>
                    Add your device&apos;s own security as a second way to unlock — so you
                    don&apos;t type your passphrase for every signature. We can&apos;t tell
                    which sensor your device uses; the device decides (Face ID, Touch ID,
                    fingerprint, or your passcode).
                  </p>
                  {deviceUnlockAvailable ? (
                    <PrimaryButton className="mb-3" disabled={busy} onClick={enrollDeviceUnlock}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />}
                      Set up device unlock
                    </PrimaryButton>
                  ) : (
                    <div className="mb-3 flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        This device doesn&apos;t offer a built-in unlock we can use. Your passphrase
                        stays your way in — it works everywhere.
                      </span>
                    </div>
                  )}
                  <ErrorNote error={error} />
                  <AeButton variant="ghost" fullWidth disabled={busy} onClick={() => record && goToRecovery(record)}>
                    {deviceUnlockAvailable ? 'Skip — use my passphrase' : 'Continue'}
                  </AeButton>
                </AeCard>
                )}

                {step === 'recovery' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={LifeBuoy} />
                  <h2 className={heading}>Save your recovery code</h2>
                  <p className="text-sm text-amber-300/90 mb-4">
                    Shown once, now. It unlocks the wallet on this device if you forget your
                    passphrase or your passkey stops working. It cannot bring a wallet back from a
                    lost or wiped device. Store it somewhere other than this device.
                  </p>
                  <p className="rounded-xl border border-border bg-muted/60 px-3 py-3 font-mono text-sm break-all text-center text-foreground mb-2">
                    {recoveryCode}
                  </p>
                  <AeButton
                    variant="ghost"
                    fullWidth
                    className="mb-4"
                    onClick={() => {
                      navigator.clipboard?.writeText(recoveryCode)
                        .then(() => setCopied(true))
                        .catch(() => setError('Couldn’t copy — write the code down instead.'));
                    }}
                  >
                    {copied ? <CircleCheck className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                    {copied ? 'Copied' : 'Copy code'}
                  </AeButton>
                  <label className="mb-4 flex items-start gap-2 text-sm text-foreground" htmlFor="recovery-saved">
                    <input
                      id="recovery-saved"
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[#70efed]"
                      checked={recoverySaved}
                      onChange={(e) => setRecoverySaved(e.target.checked)}
                    />
                    <span>I&apos;ve saved my recovery code somewhere safe.</span>
                  </label>
                  <ErrorNote error={error} />
                  <PrimaryButton disabled={!recoverySaved} onClick={finish}>
                    Finish setup
                  </PrimaryButton>
                </AeCard>
                )}

                {step === 'passkey-mnemonic' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={Wallet} />
                  <h2 className={heading}>Back up your wallet</h2>
                  <p className={description}>
                    Your passkey generated this wallet. If you lose it, you need these 12 words to
                    restore your wallet in the Superhero Wallet app on iOS or Android. Losing both
                    means losing access. The backup file contains the words in plain text.
                  </p>
                  <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Anyone with these words can access your wallet and all its accounts.
                      Never share them.
                    </span>
                  </div>
                  <p className="mb-2 text-sm font-medium text-foreground">12-word recovery phrase</p>
                  {mnemonicRevealed ? (
                    <ol
                      className="grid grid-cols-2 gap-2 mb-2 sm:grid-cols-3"
                      aria-label="Recovery phrase"
                      data-testid="backup-mnemonic"
                    >
                      {backupMnemonic.split(' ').map((word, index) => (
                        <li key={word + String(index)} className="min-w-0 rounded-lg border border-border bg-muted/60 px-2 py-2 text-sm text-foreground">
                          <span className="mr-1 text-muted-foreground">{index + 1}</span>
                          <span className="break-all">{word}</span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className="mb-2 flex items-center justify-center gap-2 rounded-xl border border-border bg-muted/60 px-3 py-5 text-sm text-muted-foreground">
                      <EyeOff className="h-4 w-4" />
                      Hidden
                    </div>
                  )}
                  <div className="mb-4 flex gap-2">
                    <AeButton variant="ghost" fullWidth onClick={() => setMnemonicRevealed((v) => !v)}>
                      {mnemonicRevealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      {mnemonicRevealed ? 'Hide' : 'Reveal'}
                    </AeButton>
                    <AeButton
                      variant="ghost"
                      fullWidth
                      onClick={() => {
                        navigator.clipboard?.writeText(backupMnemonic)
                          .then(() => setMnemonicCopied(true))
                          .catch(() => setError('Couldn’t copy — write down the phrase or download the backup instead.'));
                      }}
                    >
                      {mnemonicCopied ? <CircleCheck className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                      {mnemonicCopied ? 'Copied' : 'Copy phrase'}
                    </AeButton>
                  </div>
                  <ErrorNote error={error} />
                  <PrimaryButton className="mb-3" onClick={() => { downloadBackup(); finish(); }}>
                    <Download className="h-4 w-4" />
                    Download backup file
                  </PrimaryButton>
                  {canShareFile && (
                    <AeButton variant="ghost" fullWidth className="mb-3" onClick={shareBackup}>
                      <Share2 className="h-4 w-4" />
                      Share backup file
                    </AeButton>
                  )}
                  <AeButton variant="ghost" fullWidth onClick={finish}>
                    Skip for now
                  </AeButton>
                </AeCard>
                )}

                {step === 'done' && (
                <AeCard variant="glass" hover={false} className="ui-panel w-full p-6">
                  <IconChip icon={CircleCheck} tone="success" />
                  <h2 className={heading}>Wallet ready</h2>
                  <p className="text-sm text-muted-foreground mb-1">Your public address for receiving AE</p>
                  <p className="text-xs font-mono break-all text-emerald-400 mb-4">{firstAddr}</p>
                  <p className="text-xs text-muted-foreground mb-5">
                    {record && isPasskeyDerived(record)
                      ? 'Unlocks with your passkey. '
                      : `Unlocks with your ${passkeyEnrolled ? 'device, your passphrase, or your recovery code' : 'passphrase or your recovery code'}. `}
                    By default, you confirm each transaction.
                  </p>
                  {record && isPasskeyDerived(record) && (
                    <div className="mb-5 rounded-lg border border-border bg-muted/50 px-3 py-3 text-xs text-muted-foreground">
                      <p className="mb-2 font-semibold text-foreground">Use this wallet in the Superhero Wallet app</p>
                      <ol className="list-decimal space-y-1 pl-4">
                        <li>Install Superhero Wallet on iOS or Android.</li>
                        <li>Choose Import wallet.</li>
                        <li>Enter the 12 words from your recovery phrase backup in order.</li>
                      </ol>
                    </div>
                  )}
                  {firstAddr && (
                    <QuickApprovalSettings key={firstAddr} address={firstAddr} onboarding />
                  )}
                  <PrimaryButton onClick={() => onComplete?.(record as VaultRecord, firstAddr)}>
                    Open wallet
                  </PrimaryButton>
                </AeCard>
                )}
              </div>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );

  // `Dialog.Portal` already renders into <body>, so no extra `createPortal` is
  // needed (double-portalling would remount the tree on every render). Radix is
  // SSR-safe here: with no document it simply renders nothing rather than
  // throwing, and onboarding is a client-only, post-hydration surface anyway.
  return overlay;
};

export default WalletOnboarding;
