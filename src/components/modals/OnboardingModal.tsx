import React, {
  Suspense, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAtomValue, useStore } from 'jotai';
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
import { activeAccountAtom } from '@/atoms/accountAtoms';
import {
  chainNamesAtom, externalAccountsAtom, preferredChainNamesAtom, reconnectWalletAtom,
  walletConnectedAtom, walletInfoAtom,
  type ExternalAccount, type ExternalSwitch,
} from '@/atoms/walletAtoms';
import { loadManifest } from '@/features/wallet/manifest-store';
import Spinner from '@/components/Spinner';
import ChainNameStep from '@/components/onboarding/ChainNameStep';
import {
  accountHasChainName,
  dismissChainNameStep,
  getFreeClaimOffer,
  isChainNameStepDismissed,
  knownChainName,
} from '@/components/onboarding/chainNameStepGate';

// Both sign-in prompts share this flow. Web hands off to Superhero Wallet.
// Only the installed app supports local recovery phrase import.
// Lazy: bip39/argon2 must not enter the modal's chunk. Warmed on the first
// render of the PWA wallet card so the tap feels immediate.
const loadWalletOnboarding = () => import('@/features/wallet/components/WalletOnboarding');
const WalletOnboarding = React.lazy(loadWalletOnboarding);

type Props = {
  onClose: () => void;
  onConnected?: (address: string) => void;
  /** Opened from the account list, next to accounts that are already here. */
  adding?: boolean;
};

// How long the name lookup may hold the modal open before the step is skipped.
const CHAIN_NAME_LOOKUP_TIMEOUT_MS = 4000;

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
const OnboardingModal = ({ onClose, onConnected, adding = false }: Props) => {
  const { t } = useTranslation();
  const store = useStore();
  const { connectWallet, connectingWallet, deepLinkAddAccount } = useWalletConnect();
  const { activeAccount, addStaticAccount, setAccounts } = useAeSdk();
  const leaveOutsideWallet = useCallback(() => {
    store.set(walletConnectedAtom, false);
    store.set(walletInfoAtom, undefined);
    setAccounts([]);
  }, [setAccounts, store]);
  const device = useMemo(() => getDeviceInfo(), []);
  // Read once: display mode does not change within the life of the modal, and a
  // card that swapped meaning mid-flow would move a control out from under the user.
  const [pwa] = useState(isStandalone);
  const { t: copy } = useTranslation('common', { keyPrefix: 'walletAccess' });
  // This browser keeps one wallet of its own. Once it is here, only an outside one can be added.
  const [outsideOnly] = useState(() => adding && !!loadManifest()?.accounts.length);
  const [path, setPath] = useState<Path | null>(outsideOnly ? 'connect' : null);
  const [problem, setProblem] = useState<Exclude<ExternalSwitch, 'switched'> | null>(null);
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
  // Set once a wallet is connected: the modal then shows the .chain name step
  // (or the short lookup before it) instead of the sign-in cards.
  const [nameStep, setNameStep] = useState<{ address: string; phase: 'checking' | 'pick' } | null>(null);
  const finishedRef = useRef(false);
  const pendingAccountRef = useRef<string | null>(null);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  useEffect(() => { if (pwa) loadWalletOnboarding().catch(() => {}); }, [pwa]);
  // The "Connect wallet" and onboarding modals are this one component.
  useEffect(() => { track('wallet_connect_open'); }, []);

  const finish = useCallback((account: string) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    pendingAccountRef.current = null;
    onClose();
    onConnectedRef.current?.(account);
  }, [onClose]);

  // Closing the modal on the name step (Escape, outside click) is a "Later":
  // the caller still learns the wallet is connected.
  useEffect(() => () => {
    const account = pendingAccountRef.current;
    if (!account || finishedRef.current) return;
    finishedRef.current = true;
    dismissChainNameStep(account);
    onConnectedRef.current?.(account);
  }, []);

  const advanceAfterConnect = useCallback((account: string) => {
    if (didAdvanceRef.current) return;
    didAdvanceRef.current = true;
    connectRequestedRef.current = false;
    track('wallet_connected');
    if (
      isChainNameStepDismissed(account)
      || knownChainName(chainNames[account], preferredChainNames[account]?.name)
    ) {
      finish(account);
      return;
    }
    pendingAccountRef.current = account;
    // Start the "is it free" read now, so the step opens with the right title.
    getFreeClaimOffer();
    setNameStep({ address: account, phase: 'checking' });
  }, [chainNames, finish, preferredChainNames]);

  // Users who already own a name skip the step; an unknown answer skips it too.
  const checkingAddress = nameStep?.phase === 'checking' ? nameStep.address : null;
  useEffect(() => {
    if (!checkingAddress) return undefined;
    let settled = false;
    const settle = (hasName: boolean | null) => {
      if (settled) return;
      settled = true;
      if (hasName === false) setNameStep({ address: checkingAddress, phase: 'pick' });
      else finish(checkingAddress);
    };
    const timeoutId = window.setTimeout(() => settle(null), CHAIN_NAME_LOOKUP_TIMEOUT_MS);
    accountHasChainName(checkingAddress).then(settle);
    return () => {
      settled = true;
      window.clearTimeout(timeoutId);
    };
  }, [checkingAddress, finish]);

  useEffect(() => {
    if (!connectRequestedRef.current || !activeAccount) return;
    advanceAfterConnect(activeAccount);
  }, [activeAccount, advanceAfterConnect]);

  /** Until the wallet answers with another account, the active one stays. */
  const addFromWallet = useCallback(async () => {
    const result = await store.get(reconnectWalletAtom).switchTo();
    if (result === 'switched') {
      advanceAfterConnect(store.get(activeAccountAtom) as string);
      return;
    }
    const used = store.get(externalAccountsAtom) as ExternalAccount[];
    if (result === 'not-found' && !used.some(({ walletInfo }) => walletInfo?.type === 'extension')) {
      setWaiting(true);
      await deepLinkAddAccount();
      return;
    }
    setProblem(result);
  }, [advanceAfterConnect, deepLinkAddAccount, store]);

  const handleWalletConnect = useCallback(async () => {
    setWaiting(false);
    setProblem(null);
    if (adding) {
      await addFromWallet();
      return;
    }
    connectRequestedRef.current = true;
    didAdvanceRef.current = false;
    const connectedAccount = await connectWallet();
    if (!connectedAccount) {
      // A deep link may still return an address later.
      if (!didAdvanceRef.current) setWaiting(true);
      return;
    }
    advanceAfterConnect(connectedAccount);
  }, [adding, addFromWallet, connectWallet, advanceAfterConnect]);

  const handleDeviceWallet = useCallback((account: string) => {
    if (adding) leaveOutsideWallet();
    advanceAfterConnect(account);
  }, [adding, advanceAfterConnect, leaveOutsideWallet]);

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
          {close}
        </header>
        {nameStep.phase === 'checking' ? (
          <div className="wa-wait" role="status">
            <Spinner className="h-5 w-5" />
            {copy('naming')}
          </div>
        ) : (
          <>
            <p className="wa-label">{copy('optional')}</p>
            <ChainNameStep
              address={nameStep.address}
              onDone={(result) => {
                if (result === 'skipped') dismissChainNameStep(nameStep.address);
                finish(nameStep.address);
              }}
            />
          </>
        )}
      </div>
    );
  }

  const existing = path === 'connect';
  const deviceHint = device.isMobile ? copy('mobile') : copy('browser');
  return (
    <div className="wallet-access" data-screen={path || 'home'}>
      <header className="wa-banner sh-ink">
        <img src="/manifesto/wallet.webp" alt="" />
        <h2 className="ink-title">{adding ? t('common.accounts.add') : copy('title')}</h2>
        {close}
      </header>
      <div className="wa-content">
        {path ? (
          <>
            {!outsideOnly && (
              <button type="button" className="wa-back" disabled={connectingWallet} onClick={() => setPath(null)}>
                <ChevronLeft size={18} />
                {copy('back')}
              </button>
            )}
            <h3 className="wa-title" tabIndex={-1} ref={panelTitle}>
              {existing && copy(pwa ? 'import' : 'connectTitle')}
              {!existing && copy('start')}
            </h3>
          </>
        ) : !adding && <p className="wa-lead">{copy('lead')}</p>}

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
              <li>{adding ? t('common.accounts.addStep') : copy('connectStep')}</li>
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
            {problem && (
              <p role="alert" className="wa-pending">
                {t(problem === 'other-account' ? 'common.accounts.sameAccount' : `common.accounts.problem.${problem}`)}
              </p>
            )}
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
            onConnected={handleDeviceWallet}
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
        {!path && !adding && (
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
