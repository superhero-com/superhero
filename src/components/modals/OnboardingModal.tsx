import React, {
  Suspense, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  ArrowUpRight, ChevronLeft, ChevronRight, ShieldCheck, Smartphone, Wallet, X,
} from 'lucide-react';
import { WalletButton } from '@/components/WalletButton';
import '@/features/manifesto/ink.css';
import './WalletAccess.css';
import { useAeSdk, useWalletConnect } from '@/hooks';
import PasskeyConnectCard from '@/components/PasskeyConnectCard';
import AgentOnboardCard from '@/components/AgentOnboardCard';
import { isStandalone } from '@/utils/displayMode';
import { track } from '@/lib/journey';
import { MobileAppCard } from '@/components/MobileAppInstall';
import chromeLogoUrl from '@/svg/brands/chrome-logo.svg';
import firefoxLogoUrl from '@/svg/brands/firefox-logo.svg';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';
import { chainNamesAtom, nameSetupAtom, preferredChainNamesAtom } from '@/atoms/walletAtoms';
import Spinner from '@/components/Spinner';
import ChainNameStep from '@/components/onboarding/ChainNameStep';
import { knownChainName } from '@/utils/chainNames';
import { lookupNameStep, type NameLookup } from '@/components/onboarding/chainNameStepGate';
import { useViewerAccess } from '@/features/profile-images/useViewerAccess';

// Both sign-in prompts share this flow. Web hands off to Superhero Wallet.
// Only the installed app supports local recovery phrase import.
// Lazy: bip39/argon2 must not enter the modal's chunk. Warmed on the first
// render of the PWA wallet card so the tap feels immediate.
const loadWalletOnboarding = () => import('@/features/wallet/components/WalletOnboarding');
const WalletOnboarding = React.lazy(loadWalletOnboarding);

type Props = {
  onClose: () => void;
  onConnected?: (address: string) => void;
  resumeAddress?: string;
};

// How long the name lookup may hold the modal open before offering Retry.
const CHAIN_NAME_LOOKUP_TIMEOUT_MS = 8000;

const APP_LINKS = {
  walletIos: 'https://apps.apple.com/us/app/superhero-wallet/id1502786641',
  walletAndroid: 'https://play.google.com/store/apps/details?id=com.superhero.cordova',
} as const;

function getDeviceInfo() {
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isMobile = isAndroid || isIOS || /Mobi/i.test(ua);
  const isFirefox = /Firefox\//i.test(ua);
  const isChromeFamily = (
    /Chrome\//i.test(ua) || /Chromium\//i.test(ua)
  ) && !/Edg\//i.test(ua) && !/OPR\//i.test(ua);
  return {
    isAndroid, isIOS, isMobile, isFirefox, isChromeFamily,
  };
}

type Path = 'create' | 'connect';
const OnboardingModal = ({ onClose, onConnected, resumeAddress }: Props) => {
  const { t } = useTranslation();
  const { connectWallet, connectingWallet, disconnectWallet } = useWalletConnect();
  const { signOut } = useViewerAccess();
  const { activeAccount, addStaticAccount } = useAeSdk();
  const device = useMemo(() => getDeviceInfo(), []);
  // Read once: display mode does not change within the life of the modal, and a
  // card that swapped meaning mid-flow would move a control out from under the user.
  const [pwa] = useState(isStandalone);
  const { t: copy } = useTranslation('common', { keyPrefix: 'walletAccess' });
  const [path, setPath] = useState<Path | null>(null);
  const [waiting, setWaiting] = useState(false);
  const panelTitle = useRef<HTMLHeadingElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const previousPath = useRef<Path | null>(null);
  useEffect(() => {
    if (path) panelTitle.current?.focus();
    else if (previousPath.current) {
      choices.current?.querySelector<HTMLButtonElement>(`[data-path="${previousPath.current}"]`)?.focus();
    }
    previousPath.current = path;
  }, [path]);
  const [importOpen, setImportOpen] = useState(false);
  const connectRequestedRef = useRef(false);
  const didAdvanceRef = useRef(false);
  const chainNames = useAtomValue(chainNamesAtom);
  const preferredChainNames = useAtomValue(preferredChainNamesAtom);
  const setPending = useSetAtom(nameSetupAtom);
  const [nameStep, setNameStep] = useState<{
    address: string;
    phase: 'checking' | 'pick' | 'waiting' | 'error';
  } | null>(null);
  const finishedRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  useEffect(() => { if (pwa) loadWalletOnboarding().catch(() => {}); }, [pwa]);
  // The "Connect wallet" and onboarding modals are this one component.
  useEffect(() => { track('wallet_connect_open'); }, []);

  const finish = useCallback((account: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setPending(null);
    closeRef.current();
    onConnectedRef.current?.(account);
  }, [setPending]);

  const advanceAfterConnect = useCallback((account: string, resume = false) => {
    if (didAdvanceRef.current || finishedRef.current) return;
    didAdvanceRef.current = true;
    connectRequestedRef.current = false;
    if (!resume) track('wallet_connected');
    safeLocalStringStorage.removeItem(`sh:chain-name-step-dismissed:${account}`);
    if (knownChainName(chainNames[account], preferredChainNames[account]?.name)) {
      finish(account);
      return;
    }
    setPending(account);
    setNameStep({ address: account, phase: 'checking' });
  }, [chainNames, finish, preferredChainNames, setPending]);

  useEffect(() => {
    if (resumeAddress) advanceAfterConnect(resumeAddress, true);
  }, [advanceAfterConnect, resumeAddress]);

  // Never carry a successful lookup or an in-flight claim over to a different wallet.
  const previousAccount = useRef(activeAccount);
  useEffect(() => {
    const disconnected = previousAccount.current && !activeAccount;
    previousAccount.current = activeAccount;
    if (!nameStep || finishedRef.current) return;
    if (disconnected) {
      finishedRef.current = true;
      setPending(null);
      closeRef.current();
      return;
    }
    if (!activeAccount || nameStep.address === activeAccount) return;
    didAdvanceRef.current = false;
    advanceAfterConnect(activeAccount, true);
  }, [activeAccount, advanceAfterConnect, nameStep, setPending]);

  const retryLookup = () => {
    if (nameStep) setNameStep({ address: nameStep.address, phase: 'checking' });
  };

  useEffect(() => {
    if (!nameStep || nameStep.phase === 'pick' || nameStep.phase === 'error') return undefined;
    const { address } = nameStep;
    let settled = false;
    const settle = (phase: NameLookup) => {
      if (settled || finishedRef.current) return;
      settled = true;
      if (phase === 'named') finish(address);
      else setNameStep({ address, phase });
    };
    const delay = nameStep.phase === 'waiting' ? 5000 : 0;
    const lookup = () => lookupNameStep(address).then(settle);
    const poll = delay ? window.setTimeout(lookup, delay) : undefined;
    if (!delay) lookup();
    const timeout = window.setTimeout(() => settle('error'), CHAIN_NAME_LOOKUP_TIMEOUT_MS + delay);
    return () => {
      settled = true;
      window.clearTimeout(timeout);
      window.clearTimeout(poll);
    };
  }, [nameStep, finish]);

  useEffect(() => {
    if (!connectRequestedRef.current || !activeAccount) return;
    advanceAfterConnect(activeAccount);
  }, [activeAccount, advanceAfterConnect]);

  const handleWalletConnect = useCallback(async () => {
    setWaiting(false);
    connectRequestedRef.current = true;
    didAdvanceRef.current = false;
    const connectedAccount = await connectWallet();
    if (!connectedAccount) {
      // A deep link may still return an address later.
      if (!didAdvanceRef.current) setWaiting(true);
      return;
    }
    advanceAfterConnect(connectedAccount);
  }, [connectWallet, advanceAfterConnect]);

  const extensionLinks = useMemo(() => {
    const chrome = {
      label: t('common.modals.connectWallet.getExtensionChrome'),
      href: 'https://chrome.google.com/webstore/detail/superhero-wallet/mnhmmkepfddpifjkamaligfeemcbhdne',
      logo: chromeLogoUrl,
    };
    const firefox = {
      label: t('common.modals.connectWallet.getExtensionFirefox'),
      href: 'https://addons.mozilla.org/en-US/firefox/addon/superhero-wallet/',
      logo: firefoxLogoUrl,
    };
    if (device.isChromeFamily) return [chrome];
    if (device.isFirefox) return [firefox];
    return [chrome, firefox];
  }, [device, t]);

  const close = (
    <button className="wa-close" type="button" onClick={onClose} aria-label={t('common.buttons.close')}>
      <X size={19} />
    </button>
  );

  if (nameStep) {
    return (
      <div className="wallet-access wa-naming">
        <header className="wa-banner sh-ink">
          <img src="/manifesto/wallet.webp" alt="" />
          <h2 className="ink-title">{copy('connected')}</h2>
        </header>
        {nameStep.phase === 'pick' && (
          <ChainNameStep
            key={nameStep.address}
            address={nameStep.address}
            onDone={() => finish(nameStep.address)}
            onRecheck={retryLookup}
          />
        )}
        {nameStep.phase === 'error' && (
          <div className="wa-lookup-error">
            <p role="alert">{copy('lookupFailed')}</p>
            <button type="button" onClick={retryLookup}>{t('common.buttons.retry')}</button>
          </div>
        )}
        {(nameStep.phase === 'checking' || nameStep.phase === 'waiting') && (
          <div className="wa-wait" role="status">
            <Spinner className="h-5 w-5" />
            {nameStep.phase === 'checking' ? copy('naming') : t('common.chainNameStep.processing')}
          </div>
        )}
        <button
          className="wa-disconnect"
          type="button"
          onClick={async () => {
            finishedRef.current = true;
            signOut?.();
            await disconnectWallet();
            setPending(null);
            onClose();
          }}
        >
          {t('common.buttons.disconnect')}
        </button>
      </div>
    );
  }

  if (resumeAddress) return <div className="wa-wait" role="status">{copy('naming')}</div>;

  const existing = path === 'connect';
  const deviceHint = device.isMobile ? copy('mobile') : copy('browser');
  return (
    <div className="wallet-access" data-screen={path || 'home'}>
      <header className="wa-banner sh-ink">
        <img src="/manifesto/wallet.webp" alt="" />
        <h2 className="ink-title">{copy('title')}</h2>
        {close}
      </header>
      <div className="wa-content">
        {path ? (
          <>
            <button type="button" className="wa-back" disabled={connectingWallet} onClick={() => setPath(null)}>
              <ChevronLeft size={18} />
              {copy('back')}
            </button>
            <h3 className="wa-title" tabIndex={-1} ref={panelTitle}>
              {existing && copy(pwa ? 'import' : 'connectTitle')}
              {!existing && copy('start')}
            </h3>
          </>
        ) : <p className="wa-lead">{copy('lead')}</p>}

        {existing && pwa && (
          <div className="wa-steps">
            <p>{copy('importStep')}</p>
            <button type="button" className="wa-primary" disabled={importOpen} onClick={() => setImportOpen(true)}>
              {copy('importAction')}
              <ChevronRight size={18} />
            </button>
          </div>
        )}
        {existing && !pwa && (
          <div className="wa-steps">
            <ol>
              <li>{copy('connectStep')}</li>
              <li>{copy('approve')}</li>
            </ol>
            <WalletButton
              onClick={handleWalletConnect}
              disabled={connectingWallet}
              aria-busy={connectingWallet}
            >
              {connectingWallet ? t('common.buttons.connecting') : t('common.buttons.connectWalletDex')}
            </WalletButton>
            {waiting && <p role="status" className="wa-pending">{copy('pending')}</p>}
            <div className="wa-download">
              <p>{copy('install')}</p>
              {device.isMobile ? (
                <a href={device.isIOS ? APP_LINKS.walletIos : APP_LINKS.walletAndroid} target="_blank" rel="noopener noreferrer">
                  <Smartphone size={18} />
                  {device.isIOS ? t('common.modals.connectWallet.downloadAppStore') : t('common.modals.connectWallet.downloadGooglePlay')}
                  <ArrowUpRight size={16} />
                </a>
              ) : extensionLinks.map((ext) => (
                <a key={ext.href} href={ext.href} target="_blank" rel="noopener noreferrer">
                  <img src={ext.logo} width="16" height="16" alt="" />
                  {ext.label}
                  <ArrowUpRight size={16} />
                </a>
              ))}
            </div>
          </div>
        )}

        <div ref={choices} className="wa-options">
          {/* Keep the passkey probe and preloaded chunk alive across screens. */}
          <PasskeyConnectCard
            existing={existing}
            disabled={connectingWallet || importOpen}
            preview={path === 'create'}
            onPreview={() => setPath('create')}
            onConnected={advanceAfterConnect}
          />
          {!path && (
            <button
              type="button"
              data-testid="wallet-option"
              data-path="connect"
              className="wa-option wa-existing"
              onClick={() => { setWaiting(false); setPath('connect'); }}
            >
              <span className="wa-icon"><Wallet size={24} /></span>
              <span>
                <strong>{copy('existing')}</strong>
                <span>{pwa ? copy('pwa') : deviceHint}</span>
              </span>
              <ChevronRight size={21} />
            </button>
          )}
        </div>
        <div className="wa-privacy">
          <ShieldCheck size={20} aria-hidden="true" />
          <p>{copy('privacy')}</p>
        </div>
        {!path && (
          <div className="wa-extras">
            <MobileAppCard />
            <AgentOnboardCard />
          </div>
        )}
        <footer>
          {t('common.modals.connectWallet.agreePrefix')}
          {' '}
          <Link to="/terms" onClick={onClose}>{t('common.layout.termsOfUse')}</Link>
          {' '}
          {t('common.modals.connectWallet.and')}
          {' '}
          <Link to="/privacy" onClick={onClose}>{t('common.layout.privacyPolicy')}</Link>
          .
        </footer>
      </div>
      {/* PWA import flow. A full-screen layer above this modal (it is its own
          Radix dialog); `entry="import"` opens it on the phrase field and Back
          from there returns here. Adopting the address installs the in-page
          signer through `makeSigner`, since import wrote it into the manifest. */}
      {importOpen && (
        <Suspense fallback={<p className="wa-wait" role="status">{copy('loading')}</p>}>
          <WalletOnboarding
            entry="import"
            onCancel={() => setImportOpen(false)}
            onComplete={(_record, address) => {
              setImportOpen(false);
              if (address) {
                addStaticAccount(address);
                advanceAfterConnect(address);
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
};

export default OnboardingModal;
