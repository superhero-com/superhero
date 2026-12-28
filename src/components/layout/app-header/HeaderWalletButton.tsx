import { ChevronUp, LogOut } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/ae-dropdown-menu';
import { useViewerAccess } from '@/features/profile-images/useViewerAccess';
import { useAccount } from '@/hooks';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useChainName } from '@/hooks/useChainName';
import { useWalletConnect } from '@/hooks/useWalletConnect';
import { QuickApprovalMenuItem } from './QuickApprovalMenuItem';
import { Head } from './InkIcons';

const HeaderWalletButton = () => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const { chainName } = useChainName(activeAccount || '');
  const { disconnectWallet } = useWalletConnect();
  const { signOut } = useViewerAccess();
  const { decimalBalance } = useAccount();
  const handleLogout = async () => {
    signOut?.();
    await disconnectWallet();
    window.location.reload();
  };

  if (!activeAccount) return <ConnectWalletButton block />;

  const name = chainName || `${activeAccount.slice(0, 6)}…${activeAccount.slice(-6)}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('aria.accountMenu')}
          title={name}
          className="group flex w-full min-w-0 min-h-11 items-center gap-2 rounded-lg p-1 text-white hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-[#70efed] data-[state=open]:bg-white/10"
        >
          <AddressAvatar address={activeAccount} size={36} className="shrink-0" />
          <bdi className="min-w-0 flex-1 truncate text-start text-sm font-bold">{name}</bdi>
          <ChevronUp size={16} className="shrink-0 text-[#c9c0db] group-data-[state=open]:rotate-180" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="z-[1101] w-[min(270px,90vw)] rounded-lg border-[#59426e] bg-[#19142a] p-2 text-white"
        align="start"
        side="top"
        sideOffset={8}
        collisionPadding={8}
      >
        <div className="px-2 pt-2">
          {chainName && <bdi className="block break-all text-sm font-bold">{chainName}</bdi>}
          <span dir="ltr" className="block break-all font-mono text-xs text-[#c9c0db]">{activeAccount}</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-3 text-sm">
          <span className="text-[#c9c0db]">{t('labels.balance')}</span>
          <strong dir="ltr" className="break-all text-[#70efed]">
            {decimalBalance.prettify()}
            {' '}
            AE
          </strong>
        </div>
        <QuickApprovalMenuItem address={activeAccount} />
        <DropdownMenuSeparator className="bg-white/10" />
        <DropdownMenuItem asChild className="min-h-11 cursor-pointer gap-2 focus:bg-white/10 focus:text-white">
          <Link to={`/users/${activeAccount}`}>
            <Head size={17} aria-hidden />
            {t('aria.viewProfile')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={handleLogout}
          className="min-h-11 cursor-pointer gap-2 text-[#ff91c7] focus:bg-white/10 focus:text-[#ff91c7]"
        >
          <LogOut size={17} aria-hidden />
          {t('buttons.disconnect')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default HeaderWalletButton;
