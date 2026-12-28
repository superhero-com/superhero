import React, {
  useEffect, useMemo, useRef, useState,
} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSetAtom } from 'jotai';
import {
  Check, ChevronDown, Copy, Ellipsis, Globe, LogOut, User,
} from 'lucide-react';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import AddressAvatar from '@/components/AddressAvatar';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/ae-dropdown-menu';
import { AccountChatLine } from '@/features/accounts/AccountChatLine';
import { accountSwitcherOpenAtom } from '@/features/accounts/state';
import { AccountSettingsItem } from '@/features/profile-images/AccountSettingsDialog';
import { useViewerAccess } from '@/features/profile-images/useViewerAccess';
import { useChainName } from '@/hooks/useChainName';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { useExperimentalDex } from '@/hooks/useExperimentalDex';
import { useStatsPreference } from '@/hooks/useStatsPreference';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { copyToClipboard } from '../../../utils/address';
import { useWalletConnect } from '../../../hooks/useWalletConnect';
import LanguageSwitcher from '../LanguageSwitcher';
import MobileNetworkStats from '../MobileNetworkStats';
import { Tune } from './InkIcons';
import {
  type NavigationItem, getActiveNavigationPath, getNavigationItems,
} from './navigationItems';
import './Navigation.css';
import './MobileMenuDrawer.css';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const DESKTOP = '(min-width: 1024px)';
const SWIPE_DISTANCE = 50;

/**
 * The mobile menu (☰): your account on top, then every page in the same order
 * as the desktop sidebar.
 */
const MobileMenuDrawer = ({ open, onOpenChange }: Props) => {
  const { t, i18n } = useTranslation('common');
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { activeAccount } = useAeSdk();
  const { disconnectWallet } = useWalletConnect();
  const { signOut } = useViewerAccess();
  const setSettingsOpen = useSetAtom(contentSettingsOpenAtom);
  const setSwitcherOpen = useSetAtom(accountSwitcherOpenAtom);
  const [experimental] = useExperimentalDex();
  const [stats] = useStatsPreference();
  const { chainName } = useChainName(activeAccount || '');
  const [copied, setCopied] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const items = useMemo(() => getNavigationItems(experimental, stats), [experimental, stats]);
  const activePath = useMemo(() => getActiveNavigationPath(pathname, items), [pathname, items]);

  // Close after navigating, including the browser back button.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onOpenChange(false); }, [pathname]);

  // Moves the page aside while the menu is open (MobileMenuDrawer.css).
  useEffect(() => {
    if (!open) return undefined;
    const root = document.documentElement;
    root.dataset.mobileMenu = 'open';
    // Turned to a width that has the sidebar: the hidden menu must not keep the page locked.
    const desktop = window.matchMedia?.(DESKTOP);
    const close = () => { if (desktop?.matches) onOpenChange(false); };
    desktop?.addEventListener?.('change', close);
    return () => {
      delete root.dataset.mobileMenu;
      setCopied(false);
      desktop?.removeEventListener?.('change', close);
    };
  }, [open, onOpenChange]);

  // A sideways swipe back to where the menu came from closes it.
  const swipeToClose = {
    onTouchStart: ({ touches }: React.TouchEvent) => {
      touchStart.current = touches.length === 1
        ? { x: touches[0].clientX, y: touches[0].clientY } : null;
    },
    onTouchEnd: ({ changedTouches }: React.TouchEvent) => {
      const start = touchStart.current;
      touchStart.current = null;
      if (!start) return;
      const towardsStart = document.documentElement.dir === 'rtl' ? 1 : -1;
      const distance = (changedTouches[0].clientX - start.x) * towardsStart;
      const vertical = Math.abs(changedTouches[0].clientY - start.y);
      if (distance > SWIPE_DISTANCE && distance > vertical * 1.5) onOpenChange(false);
    },
  };

  const handleLogout = async () => {
    signOut?.();
    await disconnectWallet();
    window.location.reload();
  };

  const row = ({
    id, path, icon: Icon, labelKey,
  }: NavigationItem) => path && (
    <Link
      key={id}
      to={path}
      onClick={() => onOpenChange(false)}
      aria-current={path === activePath ? 'page' : undefined}
      className="sh-nav-link"
    >
      <Icon size={21} aria-hidden="true" />
      <span>{t(labelKey)}</span>
    </Link>
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="mobile-menu-dim" {...swipeToClose} />
        <Dialog.Content
          className="mobile-menu sh-side"
          aria-describedby={undefined}
          onOpenAutoFocus={() => { opener.current = document.activeElement as HTMLElement | null; }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Back to the ☰ button, unless something opened from the menu has the focus.
            if (document.activeElement === document.body) opener.current?.focus();
          }}
          {...swipeToClose}
        >
          <Dialog.Title className="sr-only">{t('labels.menu')}</Dialog.Title>

          {activeAccount ? (
            <div className="mobile-menu__account">
              <div className="flex items-center justify-between">
                <Link
                  to={`/users/${activeAccount}`}
                  onClick={() => onOpenChange(false)}
                  aria-label={t('aria.viewProfile')}
                  className="rounded-full"
                >
                  <AddressAvatar address={activeAccount} size={44} />
                </Link>
                <DropdownMenu dir={i18n.dir()}>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="mobile-menu__dots" aria-label={t('aria.accountMenu')}>
                      <Ellipsis size={22} aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" collisionPadding={10} className="sh-create-list">
                    <DropdownMenuItem onSelect={() => navigate(`/users/${activeAccount}`)}>
                      <User className="size-4" aria-hidden="true" />
                      {t('labels.profile')}
                    </DropdownMenuItem>
                    <AccountSettingsItem />
                    <DropdownMenuItem onSelect={handleLogout}>
                      <LogOut className="size-4" aria-hidden="true" />
                      {t('buttons.logout')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <button
                type="button"
                className="mobile-menu__name"
                aria-haspopup="dialog"
                onClick={() => { onOpenChange(false); setSwitcherOpen(true); }}
              >
                <strong className="truncate">{chainName || t('labels.profile')}</strong>
                <ChevronDown size={18} aria-hidden="true" />
                <span className="sr-only">{t('accounts.title')}</span>
              </button>
              <button
                type="button"
                className="mobile-menu__address"
                onClick={async () => {
                  if (await copyToClipboard(activeAccount)) setCopied(true);
                }}
                aria-label={copied ? t('buttons.copied') : t('titles.copyAddress')}
              >
                <bdi>{`${activeAccount.slice(0, 6)}…${activeAccount.slice(-3)}`}</bdi>
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              </button>
              <span role="status" className="sr-only">{copied && t('buttons.copied')}</span>
              <AccountChatLine address={activeAccount} />
            </div>
          ) : (
            <div className="mobile-menu__account"><ConnectWalletButton block /></div>
          )}

          <nav aria-label={t('labels.menu')}>
            {items.filter((item) => !item.secondary).map(row)}
            <hr />
            <button
              type="button"
              aria-haspopup="dialog"
              className="sh-nav-link"
              onClick={() => { onOpenChange(false); setSettingsOpen(true); }}
            >
              <Tune size={21} aria-hidden="true" />
              <span>{t('nav.settings')}</span>
            </button>
            {items.filter((item) => item.secondary).map(row)}
            <hr />
          </nav>
          <div className="mobile-menu__language">
            <Globe size={21} aria-hidden="true" />
            <span className="flex-1 truncate">{t('nav.language')}</span>
            <LanguageSwitcher variant="row" side="top" align="end" />
          </div>
          {pathname === '/' && <MobileNetworkStats className="mx-4 mt-2" />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default MobileMenuDrawer;
