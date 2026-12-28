import React, {
  Suspense, useEffect, useRef,
} from 'react';
import { useLocation, useNavigate, useRoutes } from 'react-router-dom';
import { useAtom } from 'jotai';
import { SHORTS_ENABLED } from './shorts-enabled';
import GlobalNewAccountEducation from './components/GlobalNewAccountEducation';
import { invitationFromHash } from './utils/invitationHash';
import ModalProvider from './components/ModalProvider';
import {
  useAeSdk, useAccount, useIsMobile, useWalletConnect,
} from './hooks';
import { loadRouteCopy } from './i18n';
import { routes } from './routes';
import './styles/genz-components.scss';
import './styles/mobile-optimizations.scss';
import './features/manifesto/ink.css';
import './features/manifesto/edition.css';
import { AppHeader } from './components/layout/app-header';
import FeedbackButton from './components/FeedbackButton';
import { NotificationsProvider } from './features/notifications';
import { ChatProvider } from './features/chat/provider/chat.provider';
import {
  NO_PROFILE_EDIT_FLOW,
  profileEditModalFlowAtom,
  profileEditModalOpenAtom,
  profileEditModalPendingAfterConnectAtom,
} from './atoms/profileEditModalAtom';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';
import { PwaInstallFab, PwaInstallGuide } from './components/PwaInstallGuide';
import { MobileAppInstallDialog } from './components/MobileAppInstall';
import { useOnceRequested } from './hooks/useOnceRequested';
import { usePwaInstall } from './hooks/usePwaInstall';
import { usePreferredChainNameSync } from './hooks/usePreferredChainName';
import { useResumeNameSetup } from './components/onboarding/useResumeNameSetup';
import { useKeyboardInset } from './hooks/useKeyboardInset';
import { isMobileDevice } from './utils/displayMode';
import { useJourneyPageViews } from './lib/journey';
import AnalyticsConsentBanner from './components/AnalyticsConsentBanner';

const ProfileEditModal = React.lazy(() => import('./components/modals/ProfileEditModal'));
const CollectInvitationLinkCard = React.lazy(
  () => import('./features/trending/components/Invitation/CollectInvitationLinkCard'),
);

const CookiesDialog = React.lazy(
  () => import('./components/modals/CookiesDialog'),
);
const TokenSelectModal = React.lazy(
  () => import('./components/modals/TokenSelect'),
);
const ImageGallery = React.lazy(
  () => import('./components/modals/ImageGallery'),
);
const AlertModal = React.lazy(() => import('./components/modals/AlertModal'));
const TransactionConfirmModal = React.lazy(
  () => import('./components/modals/TransactionConfirmModal'),
);
const ConnectWalletModal = React.lazy(
  () => import('./components/modals/ConnectWalletModal'),
);
const TipModal = React.lazy(
  () => import('./components/modals/TipModal'),
);
const OnboardingModal = React.lazy(
  () => import('./components/modals/OnboardingModal'),
);
const SendModal = React.lazy(
  () => import('./components/modals/SendModal'),
);
const ReceiveModal = React.lazy(
  () => import('./components/modals/ReceiveModal'),
);
const FollowConnectionsModal = React.lazy(
  () => import('./features/social/components/FollowConnectionsModal'),
);

const CalendarWatcher = React.lazy(() => Promise.all([
  import('./features/calendar/CalendarWatcher'), loadRouteCopy('calendar'),
]).then(([m]) => ({ default: m.CalendarWatcher })));

const ShortsWalletSync = SHORTS_ENABLED
  ? React.lazy(() => import('./features/shorts/shorts-wallet-sync')) : null;

/**
 * Chat fits the app to the visible viewport while the on-screen keyboard is open.
 * The inset is read here rather than in `App`, so the viewport events it tracks
 * re-render this container only, not every child it is handed.
 */
const AppContainer = ({ isChatRoute, children }: {
  isChatRoute: boolean; children: React.ReactNode;
}) => {
  const keyboard = useKeyboardInset();
  const keyboardOpen = isChatRoute && !!keyboard.inset;
  return (
    <div
      className={`app-container${isChatRoute ? ' app-container--chat' : ''}${keyboardOpen ? ' chat-keyboard-open' : ''}`}
      style={keyboardOpen ? { height: keyboard.visibleHeight } : undefined}
    >
      {children}
    </div>
  );
};

const App = () => {
  const navigate = useNavigate();
  const { pathname, hash } = useLocation();
  const showInvitation = useOnceRequested(!!invitationFromHash(hash));
  const isChatRoute = pathname === '/chat' || pathname.startsWith('/chat/');
  const isMobile = useIsMobile();
  const { initSdk, activeAccount, sdkInitialized } = useAeSdk();
  const {
    canPrompt, promptInstall, isIOS, isInstalled,
  } = usePwaInstall();
  const [installGuideOpen, setInstallGuideOpen] = React.useState(false);
  const [mobileAppDialogOpen, setMobileAppDialogOpen] = React.useState(false);
  // The web-app path, now reached from inside the mobile-app dialog rather than
  // straight off the install button: the native prompt where the browser gave
  // us one, the hand-written Safari steps where it did not.
  const handleInstallWebApp = React.useCallback(async () => {
    setMobileAppDialogOpen(false);
    if (canPrompt) {
      await promptInstall();
      return;
    }
    setInstallGuideOpen(true);
  }, [canPrompt, promptInstall]);
  const { loadAccountData } = useAccount();
  // Anonymous journey steps: route pattern only, batched and sent in the background.
  useJourneyPageViews(routes);
  // Keep the connected account's display name on the one it picked as preferred.
  usePreferredChainNameSync(activeAccount);
  const {
    attemptReconnection,
    walletInfo,
    connectingWallet,
    walletConnected,
  } = useWalletConnect();
  useResumeNameSetup(activeAccount, walletConnected);
  const [profileEditOpen, setProfileEditOpen] = useAtom(profileEditModalOpenAtom);
  const mountProfileEditor = useOnceRequested(profileEditOpen);
  const [signInEditFlow, setProfileEditFlow] = useAtom(profileEditModalFlowAtom);
  const profileEditFlow = signInEditFlow.account === activeAccount
    ? signInEditFlow : NO_PROFILE_EDIT_FLOW;
  const [profileEditPendingAfterConnect, setProfileEditPendingAfterConnect] = useAtom(
    profileEditModalPendingAfterConnectAtom,
  );

  // Track if we've already initialized to prevent multiple calls
  const hasInitializedRef = useRef(false);
  const loadAccountDataRef = useRef(loadAccountData);

  // Keep refs updated with latest functions
  useEffect(() => {
    loadAccountDataRef.current = loadAccountData;
  }, [loadAccountData]);

  // Initialize SDK once on mount
  useEffect(() => {
    if (hasInitializedRef.current) return;
    hasInitializedRef.current = true;
    initSdk();
  }, [initSdk]);

  // Re-establish the extension connection for a persisted wallet session, so the
  // SDK's onAddressChange keeps firing after a page refresh. attemptReconnection
  // no-ops until persisted state is present and only ever attempts once.
  // connectingWallet/walletConnected are deps so an attempt skipped because a
  // connect was in flight is retried once that connect settles.
  useEffect(() => {
    if (!sdkInitialized) return;
    attemptReconnection();
  }, [
    sdkInitialized,
    activeAccount,
    walletInfo,
    connectingWallet,
    walletConnected,
    attemptReconnection,
  ]);

  // Setup interval for periodic data refresh when account is active
  useEffect(() => {
    if (!activeAccount) return undefined;

    // Load data immediately
    loadAccountDataRef.current();

    // Then set up periodic refresh (wallet reconnection is handled in useWalletConnect).
    // Skip refreshes while the tab is hidden — a background tab doesn't need
    // account data updated every 10s.
    const interval = setInterval(() => {
      if (document.hidden) return;
      loadAccountDataRef.current();
    }, 10000);

    // The interval skips ticks while hidden, so refresh once immediately when
    // the tab becomes visible again — otherwise account/wallet UI can show data
    // that hasn't been refreshed since the last visible poll for up to 10s.
    const handleVisibilityChange = () => {
      if (!document.hidden) loadAccountDataRef.current();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeAccount]);

  useEffect(() => {
    if (!profileEditPendingAfterConnect || !activeAccount) return;
    setProfileEditPendingAfterConnect(false);
    setProfileEditOpen(true);
  }, [
    activeAccount,
    profileEditPendingAfterConnect,
    setProfileEditOpen,
    setProfileEditPendingAfterConnect,
  ]);

  const resetProfileEditFlow = () => setProfileEditFlow(NO_PROFILE_EDIT_FLOW);

  const handleProfileEditSuccess = () => {
    setProfileEditOpen(false);
    if (profileEditFlow.redirectToProfileOnClose && activeAccount) {
      navigate(`/users/${encodeURIComponent(activeAccount)}`);
    }
    resetProfileEditFlow();
  };

  const handleProfileEditDismiss = () => {
    setProfileEditOpen(false);
    resetProfileEditFlow();
  };

  return (
    <NotificationsProvider>
      {ShortsWalletSync && (
        <Suspense fallback={null}><ShortsWalletSync address={activeAccount} /></Suspense>
      )}
      {/* Mounted above the router so the relay pool survives route changes. */}
      <ChatProvider>
        <AppContainer isChatRoute={isChatRoute}>
          <GlobalNewAccountEducation />
          <AppHeader />
          <div className="app-content">
            {showInvitation && (
              <Suspense fallback={null}><CollectInvitationLinkCard /></Suspense>
            )}
          </div>
          <Suspense fallback={<div className="loading-fallback" />}>
            <ModalProvider
              registry={{
                'cookies-dialog': CookiesDialog,
                'token-select': TokenSelectModal,
                'image-gallery': ImageGallery,
                alert: AlertModal,
                'transaction-confirm': TransactionConfirmModal,
                'connect-wallet': ConnectWalletModal,
                tip: TipModal,
                onboarding: OnboardingModal,
                send: SendModal,
                receive: ReceiveModal,
                'follow-connections': FollowConnectionsModal,
              }}
            />
          </Suspense>
          {mountProfileEditor && (
            <Suspense fallback={null}>
              <ProfileEditModal
                open={profileEditOpen}
                onClose={(updatedProfile) => {
                  if (updatedProfile) handleProfileEditSuccess();
                  else handleProfileEditDismiss();
                }}
                // Hide the dialog while a save runs (or when it's dismissed mid-save), keeping the
                // flow flags (e.g. the post-onboarding redirect) intact — onClose(updated) settles
                // them on success. No onSaveError handler on purpose: a failed save is not a
                // cancel, so the flags survive and the flow can resume when the user retries.
                onHide={() => setProfileEditOpen(false)}
                showSkip={profileEditFlow.showSkip}
                onSkip={handleProfileEditDismiss}
                onClaimSuccess={
                  profileEditFlow.redirectToProfileOnClose ? handleProfileEditSuccess : undefined
                }
              />
            </Suspense>
          )}
          <Suspense fallback={<div className="loading-fallback" />}>
            <div className="app-routes-container">{useRoutes(routes as any)}</div>
          </Suspense>
          {activeAccount && (
            <Suspense fallback={null}><CalendarWatcher owner={activeAccount} /></Suspense>
          )}
          {/* Keep floating prompts clear of the chat composer. */}
          {!isMobile && !isChatRoute && <FeedbackButton />}
          <div className="app-install-affordances">
            {/* PWA install prompt — hidden on mobile iOS where the FAB takes over */}
            {!isChatRoute && !(isMobileDevice() && isIOS) && <PwaInstallPrompt />}
            {/* Mobile FAB — shown on iOS (no native prompt) or when native prompt unavailable.
              Uses isMobileDevice() (UA-based) instead of useIsMobile() (viewport-based)
              so landscape phones don't lose the install affordance. */}
            {!isChatRoute && isMobileDevice() && (isIOS || !canPrompt) && (
            <PwaInstallFab
              onOpen={() => setMobileAppDialogOpen(true)}
              isInstalled={isInstalled}
            />
            )}
          </div>
          {/* What both floating install affordances open: the store builds
              first, the PWA as the secondary line. */}
          <MobileAppInstallDialog
            open={mobileAppDialogOpen}
            onOpenChange={setMobileAppDialogOpen}
            onInstallWebApp={handleInstallWebApp}
          />
          <PwaInstallGuide
            open={installGuideOpen}
            onOpenChange={setInstallGuideOpen}
          />
          {/* Usage statistics are opt-in: nothing is recorded until the visitor allows it. */}
          <AnalyticsConsentBanner />
        </AppContainer>
      </ChatProvider>
    </NotificationsProvider>
  );
};

export default App;
