/**
 * PasskeyConnectCard
 *
 * The inline-wallet option card in OnboardingModal and ConnectWalletModal: a
 * WebAuthn unlock where the vault has a passkey, a handoff to `WalletOnboarding`
 * everywhere else. `usePasskeyConnect` owns why.
 */

import React, {
  Suspense, useEffect, useRef, useState,
} from 'react';
import {
  ChevronRight, Fingerprint, KeyRound, Loader2, Wallet,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAeSdk } from '@/hooks';
import { hasDeviceVault, usePasskeyConnect } from '@/hooks/usePasskeyConnect';
import type { OnboardingEntry } from '@/features/wallet/components/WalletOnboarding';

// One import promise for both the lazy element and the warm-up below.
const loadWalletOnboarding = () => import('@/features/wallet/components/WalletOnboarding');
const WalletOnboarding = React.lazy(loadWalletOnboarding);

interface PasskeyConnectCardProps {
  onConnected: (address: string) => void;
  preview: boolean;
  existing?: boolean;
  disabled?: boolean;
  onPreview: () => void;
}

const PasskeyConnectCard = ({
  onConnected, preview, onPreview, existing = false, disabled = false,
}: PasskeyConnectCardProps) => {
  const { t } = useTranslation('common', { keyPrefix: 'walletAccess' });
  const { addStaticAccount } = useAeSdk();
  // Offered on every surface — a browser tab as much as the installed PWA. The
  // pairing that has to hold is with `inlineSignerIndex`: a wallet created here
  // is written into the cleartext manifest, so that lookup resolves it to the
  // in-page signer and its signatures are made by the key this device holds.
  const {
    available,
    availabilityChecked,
    state,
    errorMsg,
    needsOnboarding,
    deviceWallet,
    connectedAddress,
    trigger,
    openDeviceWallet,
    resetOnboarding,
    loading,
  } = usePasskeyConnect();

  // Warm the onboarding chunk while the card is merely on screen. A new user's
  // tap has to reach a WebAuthn ceremony inside the browser's user-activation
  // window; fetching bip39/argon2 on that tap is what would blow it.
  useEffect(() => { loadWalletOnboarding().catch(() => {}); }, []);

  // A proven passkey has to reach the caller, or the card is a dead end: the
  // ceremony ran, the vault opened, and nothing connected.
  // Latched against an unmemoised `onConnected`, which re-fires this effect and
  // would connect twice. Keyed on the address rather than a flag because
  // `resetOnboarding` nulls it, and re-proving the same wallet must still connect.
  const connectedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!connectedAddress) {
      connectedRef.current = null;
      return;
    }
    if (connectedRef.current === connectedAddress) return;
    connectedRef.current = connectedAddress;
    addStaticAccount(connectedAddress);
    onConnected(connectedAddress);
  }, [connectedAddress, addStaticAccount, onConnected]);

  const hasDeviceWallet = hasDeviceVault(deviceWallet);
  // A device that can't create a passkey and holds no wallet yet: the card's
  // only way to a new wallet is a recovery phrase. Disabling it instead left a
  // brand-new web user with nothing but "connect a wallet you already have".
  const phraseOnly = availabilityChecked && !available && !hasDeviceWallet;
  const [entry, setEntry] = useState<OnboardingEntry>('passkey');

  if (needsOnboarding) {
    return (
      <Suspense fallback={<p className="wa-wait" role="status">{t('loading')}</p>}>
        <WalletOnboarding
          entry={entry}
          onCancel={resetOnboarding}
          onComplete={(_record, address) => {
            resetOnboarding();
            if (address) {
              addStaticAccount(address);
              onConnected(address);
            }
          }}
        />
      </Suspense>
    );
  }

  // Never offer to replace a wallet already present on this device.
  if (existing) {
    if (!available || deviceWallet !== 'none') return null;
    return (
      <button
        type="button"
        className="wa-restore"
        disabled={disabled || loading}
        onClick={() => {
          setEntry('restore');
          openDeviceWallet();
        }}
      >
        <Fingerprint size={18} />
        {t('restore')}
        <ChevronRight size={17} />
      </button>
    );
  }

  const open = () => {
    if (phraseOnly) {
      setEntry('phrase');
      openDeviceWallet();
      return;
    }
    setEntry('passkey');
    if (state === 'error' && hasDeviceWallet) openDeviceWallet();
    else trigger();
  };

  // Explain the backup before requesting a passkey or revealing any words.
  // Existing wallets continue directly, including passphrase-only wallets.
  if (preview && !hasDeviceWallet) {
    return (
      <div className="wa-steps">
        <ol>
          <li>{t(phraseOnly ? 'phraseStep' : 'passkeyStep')}</li>
          <li>{t(phraseOnly ? 'protect' : 'backup')}</li>
        </ol>
        <button type="button" className="wa-primary" disabled={loading || !availabilityChecked} onClick={open}>
          {loading ? <Loader2 className="animate-spin" size={18} /> : <KeyRound size={18} />}
          {t(phraseOnly ? 'show' : 'startPasskey')}
        </button>
        {errorMsg && <p role="alert">{errorMsg}</p>}
      </div>
    );
  }

  const checking = !availabilityChecked || state === 'checking';
  const unknown = deviceWallet === 'unknown';
  const SetupIcon = phraseOnly ? KeyRound : Fingerprint;
  const Icon = hasDeviceWallet ? Wallet : SetupIcon;
  let subtitle = t(phraseOnly ? 'phrase' : 'passkey');
  if (hasDeviceWallet) subtitle = t(deviceWallet === 'passkey' ? 'unlock' : 'resume');
  if (unknown) subtitle = t('checkHint');
  if (state === 'unlocking') subtitle = t('unlocking');
  if (state === 'cancelled') subtitle = t('retry');
  if (state === 'error' && errorMsg) {
    subtitle = hasDeviceWallet ? t('fallback', { errorMsg }) : errorMsg;
  }
  let title = t(hasDeviceWallet ? 'device' : 'create');
  if (unknown) title = t('check');
  if (checking) title = t('probe');
  return (
    <button
      type="button"
      data-path="create"
      className="wa-option wa-device"
      disabled={loading || !availabilityChecked}
      aria-busy={loading || !availabilityChecked}
      onClick={hasDeviceWallet || unknown ? open : onPreview}
    >
      <span className="wa-icon"><Icon size={24} /></span>
      <span>
        <strong>{title}</strong>
        {!checking && <span aria-live="polite">{subtitle}</span>}
      </span>
      {checking || loading ? <Loader2 size={19} className="animate-spin" /> : <ChevronRight size={21} />}
    </button>
  );
};

export default PasskeyConnectCard;
