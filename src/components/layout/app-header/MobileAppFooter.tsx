import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSetAtom } from 'jotai';
import AddressAvatar from '../../AddressAvatar';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { useModal } from '../../../hooks/useModal';
import { isStandalone } from '../../../utils/displayMode';
import AppNavigationItemAction from './AppNavigationItemAction';
import {
  getActiveNavigationPath,
  getMobileFooterNavigationItems,
} from './navigationItems';
import {
  profileEditModalFlowAtom,
  profileEditModalOpenAtom,
  profileEditModalPendingAfterConnectAtom,
} from '../../../atoms/profileEditModalAtom';

const MobileAppFooter = () => {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { activeAccount } = useAeSdk();
  const { openModal } = useModal();
  const setProfileEditOpen = useSetAtom(profileEditModalOpenAtom);
  const setProfileEditFlow = useSetAtom(profileEditModalFlowAtom);
  const setProfileEditPendingAfterConnect = useSetAtom(profileEditModalPendingAfterConnectAtom);
  const pwaMode = isStandalone();
  const navigationItems = useMemo(
    () => getMobileFooterNavigationItems(activeAccount, pwaMode),
    [activeAccount, pwaMode],
  );
  const footerRef = useRef<HTMLDivElement>(null);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  const activeNavPath = useMemo(
    () => getActiveNavigationPath(pathname, navigationItems),
    [navigationItems, pathname],
  );

  useEffect(() => {
    const footer = footerRef.current;
    if (!footer) return undefined;

    const observer = new ResizeObserver(() => {
      const { height } = footer.getBoundingClientRect();
      document.documentElement.style.setProperty(
        '--mobile-footer-actual-height',
        `${height}px`,
      );
    });

    observer.observe(footer);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;

    const handleResize = () => {
      setIsKeyboardOpen(viewport.height < window.innerHeight * 0.75);
    };

    viewport.addEventListener('resize', handleResize);
    return () => viewport.removeEventListener('resize', handleResize);
  }, []);

  // Every other page is in the menu (☰ in the top bar), so the bar holds the tabs only.
  const columns = navigationItems.length >= 5 ? 'grid-cols-5' : 'grid-cols-4';
  const labelSize = pwaMode ? 'text-[clamp(9.5px,2.75vw,11px)] tracking-tight' : 'text-[11px]';
  const labelClassName = `${labelSize} font-medium leading-none whitespace-nowrap rtl:whitespace-normal rtl:h-[1em] rtl:leading-[1.1]`;
  const baseItemClassName = 'no-gradient-text flex min-w-0 flex-col items-center justify-center gap-1 rounded-2xl py-2 text-center transition-colors duration-200';

  const getItemStateClassName = (isActive: boolean) => (isActive
    ? 'bg-white/10 text-[var(--standard-font-color)]'
    : 'text-[var(--light-font-color)] hover:bg-white/5 hover:text-[var(--standard-font-color)]');

  const handleSuperheroIdClick = () => {
    if (activeAccount) {
      setProfileEditOpen(true);
      return;
    }
    openModal({
      name: 'onboarding',
      props: {
        onConnected: () => {
          setProfileEditFlow({
            redirectToProfileOnClose: true,
            showSkip: true,
          });
          setProfileEditPendingAfterConnect(true);
        },
      },
    });
  };

  return (
    <div
      ref={footerRef}
      className={`mobile-app-footer fixed bottom-0 left-0 right-0 z-[1100] border-t lg:hidden transition-transform duration-200 ${isKeyboardOpen ? 'translate-y-full' : ''}`}
      style={{
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        backgroundColor: 'rgba(var(--background-color-rgb), 0.92)',
        borderTopColor: 'rgba(255, 255, 255, 0.12)',
        boxShadow: '0 -10px 28px rgba(0,0,0,0.28)',
      }}
    >
      <nav
        className={`mx-auto grid ${columns} min-h-[var(--mobile-footer-height)] max-w-[1536px] items-stretch px-1 pb-[calc(env(safe-area-inset-bottom)+6px)] pt-2`}
        aria-label={t('common.layout.mobileNavigation')}
      >
        {navigationItems.map((item) => {
          const Icon = item.icon;
          const isActive = !item.isExternal && !!item.path && item.path === activeNavPath;
          const itemClassName = `${baseItemClassName} ${getItemStateClassName(isActive)}`;
          const content = (
            <>
              {item.id === 'account' && activeAccount ? (
                <AddressAvatar address={activeAccount} size={20} />
              ) : (
                <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              )}
              <span className={labelClassName}>
                {t(item.labelKey, { ns: 'common' })}
              </span>
            </>
          );

          return (
            <AppNavigationItemAction
              key={item.id}
              item={item}
              isActive={isActive}
              className={itemClassName}
              style={{ textDecoration: 'none' }}
              onConnect={handleSuperheroIdClick}
            >
              {content}
            </AppNavigationItemAction>
          );
        })}

      </nav>
    </div>
  );
};

export default MobileAppFooter;
