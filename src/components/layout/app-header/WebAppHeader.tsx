import React, { useCallback, useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HeaderLogo } from '../../../icons';
import { NotificationBell } from '../../../features/notifications';
import HeaderWalletButton from './HeaderWalletButton';
import LanguageSwitcher from '../LanguageSwitcher';
import AppNavigationItemAction from './AppNavigationItemAction';
import {
  NavigationItem,
  getActiveNavigationPath,
  getPrimaryNavigationItems,
  getSecondaryNavigationItems,
} from './navigationItems';

const WebAppHeader = () => {
  const { t } = useTranslation('common');
  const { pathname } = useLocation();

  useEffect(() => {
    // force theme to be dark
    document.documentElement.dataset.theme = 'dark';
    try {
      localStorage.setItem('theme', 'dark');
    } catch {
      // ignore quota / private mode
    }
  }, []);

  const primaryItems = useMemo(() => getPrimaryNavigationItems(true), []);
  const secondaryItems = useMemo(() => getSecondaryNavigationItems(), []);

  const activeNavPath = useMemo(
    () => getActiveNavigationPath(pathname, [...primaryItems, ...secondaryItems]),
    [pathname, primaryItems, secondaryItems],
  );

  const noop = useCallback(() => {}, []);

  const renderItem = (item: NavigationItem) => {
    const commonClass = [
      'flex min-h-11 items-center gap-3 rounded-[10px] px-3 py-2.5',
      'text-base font-medium leading-6 transition-colors duration-200',
      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5d88ff]',
    ].join(' ');
    const isActive = !!item.path && item.path === activeNavPath;
    const itemStyles = isActive
      ? { color: 'var(--standard-font-color)', backgroundColor: 'rgba(255, 255, 255, 0.08)' }
      : { color: 'var(--light-font-color)', backgroundColor: 'transparent' };
    const Icon = item.icon;

    return (
      <AppNavigationItemAction
        key={item.id}
        item={item}
        isActive={isActive}
        className={commonClass}
        style={itemStyles}
        onConnect={noop}
        onMouseEnter={(e) => {
          if (!isActive) {
            e.currentTarget.style.color = 'var(--standard-font-color)';
            e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
          }
        }}
        onMouseLeave={(e) => {
          if (!isActive) {
            e.currentTarget.style.color = 'var(--light-font-color)';
            e.currentTarget.style.backgroundColor = 'transparent';
          }
        }}
      >
        <span className={`w-6 shrink-0 flex items-center justify-center ${isActive ? 'text-[#5d88ff]' : ''}`}>
          <Icon className="w-[18px] h-[18px]" />
        </span>
        <span className="truncate">{t(item.labelKey, { ns: 'common' })}</span>
      </AppNavigationItemAction>
    );
  };

  return (
    <aside
      className="hidden lg:flex fixed left-0 top-0 h-screen w-64 flex-col border-r z-[1000]"
      style={{
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        borderRightColor: 'rgba(255, 255, 255, 0.12)',
      }}
      aria-label={t('aria.primary')}
    >
      <div className="flex items-center justify-between h-16 px-6 shrink-0">
        <Link
          to="/"
          className="flex items-center no-underline hover:no-underline"
          style={{ color: 'var(--standard-font-color)', textDecoration: 'none' }}
          aria-label={t('labels.superheroHome')}
        >
          <HeaderLogo className="h-8 w-auto" />
        </Link>
        <NotificationBell />
      </div>

      <div className="px-4 pb-3 shrink-0">
        <LanguageSwitcher variant="bar" side="bottom" align="start" />
      </div>

      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-4" aria-label={t('aria.main')}>
        {primaryItems.map(renderItem)}
        <div className="mx-3 my-2 h-px shrink-0 bg-white/10" role="separator" />
        {secondaryItems.map(renderItem)}
      </nav>

      <div className="shrink-0 border-t border-white/10 px-3 pb-5 pt-3">
        <HeaderWalletButton />
      </div>
    </aside>
  );
};

export default WebAppHeader;
