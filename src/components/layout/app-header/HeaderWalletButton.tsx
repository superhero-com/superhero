import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/ae-dropdown-menu';
import { AccountLine, useAccountName } from '@/components/accounts/AccountLine';
import { useDeviceAccounts } from '@/features/wallet/useDeviceAccounts';
import { LogOut, Plus, Users } from 'lucide-react';
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { useModal } from '../../../hooks/useModal';
import { IconThreeDots } from '../../../icons';

/**
 * Your account at the bottom of the sidebar: avatar, name and address, plus a
 * ⋯ menu to switch accounts, add one or log out. No balance here on purpose.
 */
const HeaderWalletButton = () => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const { openModal } = useModal();
  const { accounts, isDeviceWallet, switchTo } = useDeviceAccounts();
  const navigate = useNavigate();
  const activeLabel = accounts.find((a) => a.address === activeAccount)?.label;
  const activeName = useAccountName(activeAccount || '', activeLabel);

  // If not connected, show the connect button. ConnectWalletButton owns the
  // standalone gate: in an installed PWA it opens the inline onboarding flow,
  // otherwise it opens the external connect modal.
  if (!activeAccount) {
    return (
      <ConnectWalletButton
        variant="dex"
        label={t('buttons.connectWalletDex')}
        className={[
          'min-h-11 w-full gap-2 rounded-xl text-sm sm:rounded-full',
          'sm:border-solid sm:border-white/[0.16] sm:bg-white/[0.035]',
          'sm:shadow-none hover:sm:shadow-none sm:hover:bg-white/[0.07]',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5d88ff]',
          'focus-visible:ring-0 focus-visible:ring-offset-0',
        ].join(' ')}
      />
    );
  }

  const others = accounts.filter((a) => a.address !== activeAccount);
  const openAccounts = (initialView: 'list' | 'add' | 'logout') => openModal({
    name: 'accounts',
    props: { initialView },
  });

  return (
    <div className="flex w-full items-center gap-2">
      <button
        type="button"
        onClick={() => navigate(`/users/${activeAccount}`)}
        className="min-w-0 flex-1 cursor-pointer rounded-xl border-0 bg-transparent p-2 transition-colors hover:bg-white/[0.06]"
        aria-label={t('aria.viewProfile')}
      >
        <AccountLine address={activeAccount} label={activeLabel} />
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex min-h-[36px] min-w-[36px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-solid border-white/30 p-1.5 transition-colors hover:border-white/40 hover:bg-white/10 active:bg-white/15"
            style={{ borderWidth: '1px' }}
            aria-label={t('aria.accountMenu')}
          >
            <IconThreeDots className="h-5 w-5 text-[var(--standard-font-color)]" />
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          className="z-[1101] w-[340px] max-w-[calc(100vw-24px)] border-white/10 bg-gray-900 p-2 shadow-2xl backdrop-blur-none"
          align="start"
          side="top"
          sideOffset={8}
        >
          <div className="px-2 py-2">
            <AccountLine address={activeAccount} label={activeLabel} size={40} active />
          </div>

          {others.length > 0 && (
            <>
              <DropdownMenuSeparator className="my-1" />
              <DropdownMenuLabel className="px-2 text-xs font-medium text-[var(--light-font-color)]">
                {t('accounts.switchTo')}
              </DropdownMenuLabel>
              {others.map((account) => (
                <DropdownMenuItem
                  key={account.address}
                  className="cursor-pointer rounded-lg px-2 py-2"
                  onSelect={() => { switchTo(account.address); }}
                >
                  <AccountLine address={account.address} label={account.label} size={32} />
                </DropdownMenuItem>
              ))}
            </>
          )}

          <DropdownMenuSeparator className="my-1" />
          <DropdownMenuItem className="cursor-pointer rounded-lg px-2 py-2" onSelect={() => openAccounts('list')}>
            <Users className="mr-2 h-4 w-4" />
            {t('accounts.title')}
          </DropdownMenuItem>
          {isDeviceWallet && (
            <DropdownMenuItem className="cursor-pointer rounded-lg px-2 py-2" onSelect={() => openAccounts('add')}>
              <Plus className="mr-2 h-4 w-4" />
              {t('accounts.add')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="cursor-pointer rounded-lg px-2 py-2 text-destructive focus:text-destructive"
            onSelect={() => openAccounts('logout')}
          >
            <LogOut className="mr-2 h-4 w-4" />
            {t('accounts.logoutOf', { name: activeName })}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};

export default HeaderWalletButton;
