import {
  Suspense, useCallback, useEffect, useMemo, useState,
} from 'react';
import { ChevronDown } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSetAtom } from 'jotai';
import { useStatsPreference } from '@/hooks/useStatsPreference';
import { useExperimentalDex } from '@/hooks/useExperimentalDex';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { HeaderLogo } from '../../../icons';
import { NotificationBell } from '../../../features/notifications';
import './Navigation.css';
import { CreateMenu } from './CreateMenu';
import { More, Tune } from './InkIcons';
import HeaderWalletButton from './HeaderWalletButton';
import LanguageSwitcher from '../LanguageSwitcher';
import AppNavigationItemAction from './AppNavigationItemAction';
import { getActiveNavigationPath, getAppNavigationItems, type NavigationItem } from './navigationItems';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { useModal } from '../../../hooks/useModal';
import {
  profileEditModalFlowAtom,
  profileEditModalOpenAtom,
  profileEditModalPendingAfterConnectAtom,
} from '../../../atoms/profileEditModalAtom';

const WebAppHeader = () => {
  const { t } = useTranslation('common');
  const { pathname } = useLocation();
  const { activeAccount } = useAeSdk();
  const { openModal } = useModal();
  const setProfileEditOpen = useSetAtom(profileEditModalOpenAtom);
  const setProfileEditFlow = useSetAtom(profileEditModalFlowAtom);
  const setProfileEditPendingAfterConnect = useSetAtom(profileEditModalPendingAfterConnectAtom);

  useEffect(() => {
    // force theme to be dark
    document.documentElement.dataset.theme = 'dark';
    try {
      localStorage.setItem('theme', 'dark');
    } catch {
      // ignore quota / private mode
    }
  }, []);

  const setSettingsOpen = useSetAtom(contentSettingsOpenAtom);
  const [experimental] = useExperimentalDex();
  const [stats] = useStatsPreference();
  const sidebarItems = useMemo(
    () => getAppNavigationItems(activeAccount, experimental, stats),
    [activeAccount, experimental, stats],
  );

  const handleConnect = useCallback(() => {
    if (activeAccount) {
      setProfileEditOpen(true);
      return;
    }
    openModal({
      name: 'onboarding',
      props: {
        onConnected: (account: string) => {
          setProfileEditFlow({
            account,
            redirectToProfileOnClose: true,
            showSkip: true,
          });
          setProfileEditPendingAfterConnect(true);
        },
      },
    });
  }, [
    activeAccount,
    openModal,
    setProfileEditFlow,
    setProfileEditOpen,
    setProfileEditPendingAfterConnect,
  ]);

  const activeNavPath = useMemo(
    () => getActiveNavigationPath(pathname, sidebarItems),
    [pathname, sidebarItems],
  );

  const secondary = sidebarItems.filter((item) => item.secondary);
  const activeSecondary = secondary.some((item) => item.path === activeNavPath);
  const [expanded, setExpanded] = useState(activeSecondary);

  useEffect(() => {
    if (activeSecondary) setExpanded(true);
  }, [activeSecondary, pathname]);

  const row = 'sh-nav-link flex w-full shrink-0 items-center gap-3.5 px-4 text-start text-base';
  const renderItem = (item: NavigationItem) => {
    const isActive = !!item.path && item.path === activeNavPath;
    const Icon = item.icon;
    return (
      <AppNavigationItemAction
        key={item.id}
        item={item}
        isActive={isActive}
        className={row}
        onConnect={handleConnect}
      >
        <Icon size={21} className="shrink-0" aria-hidden="true" />
        <span>{t(item.labelKey)}</span>
      </AppNavigationItemAction>
    );
  };

  return (
    <aside
      className="sh-side hidden lg:flex fixed left-0 top-0 w-64 flex-col border-r z-[1000]"
      data-expanded={expanded}
      aria-label={t('aria.primary')}
    >
      <div className="flex items-center justify-between h-20 shrink-0 px-6">
        <Link
          to="/home"
          className="flex items-center no-underline hover:no-underline"
          style={{ color: 'var(--standard-font-color)', textDecoration: 'none' }}
          aria-label={t('labels.superheroHome')}
        >
          <HeaderLogo className="h-8 w-auto" />
        </Link>
        {activeAccount && <Suspense fallback={null}><NotificationBell /></Suspense>}
      </div>

      <nav className={`flex min-h-0 flex-col overflow-y-auto px-4 pb-2 ${expanded ? 'gap-0' : 'gap-1'}`} aria-label={t('aria.main')}>
        {sidebarItems.filter((item) => !item.secondary).map(renderItem)}
        <button
          type="button"
          className={row}
          data-selected={activeSecondary && !expanded}
          aria-controls="additional-navigation"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <More size={20} aria-hidden="true" />
          {t('layout.more')}
          <ChevronDown size={16} className={`ms-auto ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        <div id="additional-navigation" hidden={!expanded} className="mt-1 shrink-0 border-t border-white/10 pt-1">
          <button
            type="button"
            aria-haspopup="dialog"
            className={row}
            onClick={() => setSettingsOpen(true)}
          >
            <Tune size={20} aria-hidden="true" />
            {t('nav.settings')}
          </button>
          {secondary.map(renderItem)}
        </div>
        <CreateMenu />
      </nav>
      <div className="mt-auto flex flex-col gap-3 px-4 pt-2 pb-6">
        <LanguageSwitcher className="sh-side__language" variant="bar" side="top" align="start" />
        <HeaderWalletButton />
      </div>
    </aside>
  );
};

export default WebAppHeader;
