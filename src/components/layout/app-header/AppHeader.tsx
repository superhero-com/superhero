import { SHORTS_ENABLED } from '@/shorts-enabled';
import { lazy, Suspense } from 'react';
import { useAtomValue } from 'jotai';
import { accountSwitcherOpenAtom } from '@/features/accounts/state';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useLocation } from 'react-router-dom';
import WebAppHeader from './WebAppHeader';
import MobileAppHeader from './MobileAppHeader';
import MobileAppFooter from './MobileAppFooter';

const ContentSettingsDialog = lazy(() => import('./ContentSettingsDialog'));
const AccountSwitcher = lazy(() => import('@/features/accounts/AccountSwitcher'));

const AppHeader = () => {
  const showSettings = useAtomValue(contentSettingsOpenAtom);
  const showAccounts = useAtomValue(accountSwitcherOpenAtom);
  const { pathname } = useLocation();
  // Match the lg navigation breakpoint. Hidden menus also subscribe to wallet
  // state and register listeners, so only mount the navigation in use.
  const mobile = useIsMobile(1024);
  const studio = pathname === '/shorts/studio' || pathname.startsWith('/shorts/studio/');
  if (SHORTS_ENABLED && studio) return null;
  return (
    <>
      {mobile ? (
        <>
          <MobileAppHeader />
          <MobileAppFooter />
        </>
      ) : <WebAppHeader />}
      {showSettings && <Suspense fallback={null}><ContentSettingsDialog /></Suspense>}
      {showAccounts && <Suspense fallback={null}><AccountSwitcher /></Suspense>}
    </>
  );
};

export default AppHeader;
