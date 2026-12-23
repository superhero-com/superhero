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
import { useTranslation } from 'react-i18next';
import { useAeSdk } from '@/hooks';
import { hasDeviceVault, usePasskeyConnect, type DeviceWallet } from '@/hooks/usePasskeyConnect';
import type { OnboardingEntry } from '@/features/wallet/components/WalletOnboarding';

// One import promise for both the lazy element and the warm-up below.
const loadWalletOnboarding = () => import('@/features/wallet/components/WalletOnboarding');
const WalletOnboarding = React.lazy(loadWalletOnboarding);

const PasskeyIcon = () => (
  <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <circle cx="14" cy="10" r="5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path
      d="M4 24c0-5.523 4.477-10 10-10s10 4.477 10 10"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <circle cx="21" cy="19" r="3" fill="currentColor" opacity="0.7" />
    <path d="M21 22v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

type CardCopy = {
  available: boolean;
  phraseOnly: boolean;
  state: string;
  errorMsg: string | null;
  deviceWallet: DeviceWallet;
  t: ReturnType<typeof useTranslation>['t'];
};

function getPasskeySubtitle({
  available, phraseOnly, state, errorMsg, deviceWallet, t,
}: CardCopy): string {
  if (state === 'unlocking') {
    return t('common.modals.onboarding.passkeyUnlocking', { defaultValue: 'Waiting for biometric…' });
  }
  if (state === 'checking') {
    return t('common.modals.onboarding.passkeyChecking', { defaultValue: 'Checking…' });
  }
  // A failed ceremony is not a locked door while the vault holds other factors,
  // so say what the next tap does instead of leaving the error as the last word.
  // Same predicate as `onCardClick`, or the copy promises a tap that re-fails.
  if (state === 'error' && errorMsg) {
    return hasDeviceVault(deviceWallet)
      ? t('common.modals.onboarding.passkeyFailedFallback', { defaultValue: '{{errorMsg}} Tap to unlock another way.', errorMsg })
      : errorMsg;
  }
  if (state === 'cancelled') {
    return hasDeviceVault(deviceWallet)
      ? t('common.modals.onboarding.passkeyCancelledFallback', { defaultValue: 'Tap to unlock another way' })
      : t('common.modals.onboarding.passkeyRetry', { defaultValue: 'Tap to try again' });
  }
  // This device's wallet has no passkey — offering one would promise a ceremony
  // that cannot run. Its passphrase still opens it, on the `exists` screen.
  if (deviceWallet === 'other-factors') {
    return t('common.modals.onboarding.deviceWalletDesc', { defaultValue: 'Continue with the wallet stored on this device' });
  }
  if (phraseOnly) {
    return t('common.modals.onboarding.phraseCreateDesc', { defaultValue: 'Passkeys aren’t available here. Create a wallet with a 12-word recovery phrase.' });
  }
  if (!available) {
    return t('common.modals.onboarding.passkeyUnavailable', { defaultValue: 'Not available on this device/browser' });
  }
  return t('common.modals.onboarding.passkeyDesc', { defaultValue: 'Face ID, Touch ID or device PIN — instant, no password' });
}

interface PasskeyConnectCardProps {
  onConnected: (address: string) => void;
}

const PasskeyConnectCard = ({ onConnected }: PasskeyConnectCardProps) => {
  const { t } = useTranslation();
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

  // ── Inline wallet: create one, or open the one already here ──────────────────
  if (needsOnboarding) {
    return (
      <div
        className="rounded-2xl border border-purple-500/20 overflow-hidden"
        style={{ background: 'rgba(139,92,246,0.06)' }}
      >
        <div className="p-4">
          <p className="text-sm font-semibold text-white mb-1">
            {hasDeviceWallet
              ? t('common.modals.onboarding.deviceWalletTitle', { defaultValue: 'Your Superhero Wallet' })
              : t('common.modals.onboarding.passkeySetupTitle', { defaultValue: 'Set up your Superhero Wallet' })}
          </p>
          <p className="text-xs text-white/60 mb-4">
            {hasDeviceWallet && t('common.modals.onboarding.deviceWalletSetupDesc', { defaultValue: 'This device already has your wallet — pick up where you left off.' })}
            {!hasDeviceWallet && entry === 'phrase' && t('common.modals.onboarding.phraseSetupDesc', { defaultValue: 'Create a wallet with a 12-word recovery phrase that you write down and keep.' })}
            {!hasDeviceWallet && entry !== 'phrase' && t('common.modals.onboarding.passkeySetupDesc', { defaultValue: 'Create a wallet secured by your device biometrics — no password needed.' })}
          </p>
          <Suspense
            fallback={(
              <div className="h-20 flex items-center justify-center">
                <svg className="animate-spin w-6 h-6 text-purple-400" viewBox="0 0 24 24" fill="none">
                  <circle
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeDasharray="30"
                    strokeDashoffset="10"
                  />
                </svg>
              </div>
            )}
          >
            {/* The tap on this card WAS the choice, so the flow runs the passkey
                ceremony, or opens on a new phrase where there is no passkey,
                instead of asking again on a second screen. Back on its first
                screen returns to this modal. */}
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
        </div>
      </div>
    );
  }

  // ── Inline wallet option card ────────────────────────────────────────────────
  const subtitle = getPasskeySubtitle({
    available, phraseOnly, state, errorMsg, deviceWallet, t,
  });
  const subtitleColor = state === 'error' ? '#fbbf24' : 'rgba(255,255,255,0.5)';
  // `available` only gates the passkey ceremony, never the card: a device
  // wallet opens with its passphrase on the `exists` screen, and with no wallet
  // here the card creates one from a recovery phrase. Once the ceremony has
  // failed, the tap must go somewhere it can still succeed: the same handoff
  // the no-passkey vault takes. A refused prompt counts, because the browser
  // reports a passkey the OS can't use the same way as a cancel.
  const onCardClick = () => {
    if (phraseOnly) {
      setEntry('phrase');
      openDeviceWallet();
      return;
    }
    setEntry('passkey');
    const ceremonyFailed = state === 'error' || state === 'cancelled';
    if (ceremonyFailed && hasDeviceWallet) openDeviceWallet();
    else trigger();
  };
  const cardBg = 'bg-gradient-to-r from-purple-600/15 to-blue-600/10 border border-purple-500/30 hover:from-purple-600/25 hover:to-blue-600/20 hover:border-purple-500/50 cursor-pointer';

  let title = t('common.modals.onboarding.passkeyTitle', { defaultValue: 'Passkey' });
  if (phraseOnly) title = t('common.modals.onboarding.phraseCreateTitle', { defaultValue: 'Create a wallet' });
  else if (deviceWallet === 'other-factors') title = t('common.modals.onboarding.deviceWalletCardTitle', { defaultValue: 'This device’s wallet' });

  return (
    <button
      type="button"
      onClick={onCardClick}
      disabled={loading || !availabilityChecked}
      className={`relative flex items-center gap-4 w-full rounded-2xl p-4 text-left border-0 transition-all duration-200 ${cardBg}`}
      style={{ outline: 'none' }}
    >
      <div
        className="flex items-center justify-center w-12 h-12 rounded-xl shrink-0"
        style={{ background: 'linear-gradient(135deg, rgba(139,92,246,0.25), rgba(59,130,246,0.15))' }}
      >
        <span className="text-purple-400"><PasskeyIcon /></span>
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-bold text-white text-sm">{title}</span>
          {!phraseOnly && state !== 'error' && (
            <span
              className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
              style={{ background: 'rgba(139,92,246,0.2)', color: '#a78bfa' }}
            >
              {t('common.modals.onboarding.recommended', { defaultValue: 'Recommended' })}
            </span>
          )}
        </div>
        <p className="text-xs mt-0.5" style={{ color: subtitleColor }}>
          {subtitle}
        </p>
      </div>

      <div className="shrink-0 text-white/30">
        {loading ? (
          <svg className="animate-spin" width="18" height="18" viewBox="0 0 18 18" fill="none">
            <circle
              cx="9"
              cy="9"
              r="7"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray="22"
              strokeDashoffset="10"
            />
          </svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
            <path
              d="M7 5l4 4-4 4"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
    </button>
  );
};

export default PasskeyConnectCard;
