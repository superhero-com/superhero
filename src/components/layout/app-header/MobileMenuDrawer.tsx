import React, { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Check, Copy, Globe, MoreHorizontal,
} from 'lucide-react';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import AddressAvatar from '@/components/AddressAvatar';
import { useAccountName, shortAddress } from '@/components/accounts/AccountLine';
import { useDeviceAccounts } from '@/features/wallet/useDeviceAccounts';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { copyToClipboard } from '../../../utils/address';
import { useModal } from '../../../hooks/useModal';
import { isStandalone } from '../../../utils/displayMode';
import LanguageSwitcher from '../LanguageSwitcher';
import {
  NavigationItem, getActiveNavigationPath, getMobileMenuNavigationItems,
} from './navigationItems';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * The mobile menu (☰): your account on top, then every page in the same order
 * as the desktop sidebar. Its first rows are the tab bar's pages, then the rest.
 */
const MobileMenuDrawer = ({ open, onOpenChange }: Props) => {
  const { t } = useTranslation('common');
  const { pathname } = useLocation();
  const { activeAccount } = useAeSdk();
  const { openModal } = useModal();
  const { accounts, switchTo } = useDeviceAccounts();
  const [copied, setCopied] = useState(false);
  const [pwaMode] = useState(isStandalone);
  const { primary, secondary } = useMemo(() => getMobileMenuNavigationItems(pwaMode), [pwaMode]);
  const activePath = useMemo(
    () => getActiveNavigationPath(pathname, [...primary, ...secondary]),
    [pathname, primary, secondary],
  );
  const activeLabel = accounts.find((a) => a.address === activeAccount)?.label;
  const activeName = useAccountName(activeAccount || '', activeLabel);
  const others = accounts.filter((a) => a.address !== activeAccount).slice(0, 2);

  // Close after navigating, including the browser back button.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onOpenChange(false); }, [pathname]);
  useEffect(() => { if (!open) setCopied(false); }, [open]);

  const openAccounts = () => {
    onOpenChange(false);
    openModal({ name: 'accounts', props: { initialView: 'list' } });
  };

  const row = (item: NavigationItem) => {
    if (!item.path) return null;
    const Icon = item.icon;
    const isActive = item.path === activePath;
    return (
      <Link
        key={item.id}
        to={item.path}
        onClick={() => onOpenChange(false)}
        aria-current={isActive ? 'page' : undefined}
        className={`flex min-h-11 items-center gap-4 rounded-xl px-3 text-[17px] font-bold no-underline transition-colors hover:no-underline ${
          isActive ? 'bg-white/[0.08] text-[var(--standard-font-color)]' : 'text-[var(--standard-font-color)] hover:bg-white/[0.05]'
        }`}
        style={{ textDecoration: 'none' }}
      >
        <Icon className={`h-6 w-6 shrink-0 ${isActive ? 'text-[#5d88ff]' : ''}`} strokeWidth={isActive ? 2.25 : 2} aria-hidden="true" />
        <span className="truncate">{t(item.labelKey)}</span>
      </Link>
    );
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1150] bg-black/60 lg:hidden data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          className="mobile-menu-drawer fixed inset-y-0 left-0 z-[1151] flex w-[82vw] max-w-[320px] flex-col overflow-hidden border-r border-solid border-white/10 outline-none lg:hidden data-[state=open]:animate-in data-[state=open]:slide-in-from-left"
          style={{
            backgroundColor: 'rgb(var(--background-color-rgb))',
            paddingTop: 'env(safe-area-inset-top, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">{t('nav.menu')}</Dialog.Title>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="px-4 pb-3 pt-4">
              {activeAccount ? (
                <>
                  <div className="flex items-center gap-1">
                    <Link
                      to={`/users/${activeAccount}`}
                      onClick={() => onOpenChange(false)}
                      aria-label={t('aria.viewProfile')}
                      className="shrink-0 rounded-full"
                    >
                      <AddressAvatar address={activeAccount} size={44} />
                    </Link>
                    <span className="flex-1" />
                    {others.map((account) => (
                      <button
                        key={account.address}
                        type="button"
                        className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0"
                        onClick={() => { switchTo(account.address); onOpenChange(false); }}
                        aria-label={`${t('accounts.switchTo')} ${account.label}`}
                      >
                        <AddressAvatar address={account.address} size={32} />
                      </button>
                    ))}
                    <button
                      type="button"
                      className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--standard-font-color)]"
                      onClick={openAccounts}
                      aria-label={t('accounts.title')}
                    >
                      <span className="flex h-8 w-8 items-center justify-center rounded-full border border-solid border-white/25">
                        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                  <div className="mt-2 truncate text-[17px] font-bold text-[var(--standard-font-color)]">{activeName}</div>
                  <button
                    type="button"
                    className="flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-mono text-sm text-[var(--light-font-color)]"
                    onClick={async () => {
                      if (await copyToClipboard(activeAccount)) setCopied(true);
                    }}
                    aria-label={copied ? t('accounts.copied') : t('buttons.copyAddress')}
                  >
                    {shortAddress(activeAccount)}
                    {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                </>
              ) : (
                <ConnectWalletButton
                  variant="dex"
                  label={t('buttons.connectWalletDex')}
                  className="h-11 w-full rounded-full text-sm"
                />
              )}
            </div>

            <nav className="flex flex-col gap-0.5 px-2" aria-label={t('nav.menu')}>
              {primary.map(row)}
              <div className="mx-3 my-2 h-px bg-white/10" role="separator" />
              {secondary.map(row)}
            </nav>

          </div>
          <div className="flex shrink-0 items-center gap-4 border-t border-solid border-white/10 px-5 py-1 text-[15px] text-[var(--standard-font-color)]">
            <Globe className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="flex-1">{t('nav.language')}</span>
            <LanguageSwitcher variant="compact" side="top" align="end" />
          </div>

        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default MobileMenuDrawer;
