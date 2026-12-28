import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DropdownMenuItem } from '@/components/ui/ae-dropdown-menu';
import { useModal } from '@/hooks';
import { isStandalone } from '@/utils/displayMode';
import {
  AccountRow, AccountRowContent, WalletKind, WalletText,
} from './AccountRow';
import ChatIdentityLine from './ChatIdentityLine';
import { SwitchStatus } from './SwitchStatus';
import { useAccountSwitch } from './useAccountSwitch';

/** The rest of the active wallet, the other wallets of this browser, and adding one. */
const AccountList = ({ onDone, menu = false }: {
  onDone: () => void;
  /** Inside a dropdown menu, where only menu items take the keyboard focus. */
  menu?: boolean;
}) => {
  const { t } = useTranslation('common');
  const { openModal } = useModal();
  const {
    accounts, activeAccount, pending, problem, switchTo,
  } = useAccountSwitch();
  const active = accounts.find(({ address }) => address === activeAccount);
  const others = accounts.filter((account) => account !== active);
  // The installed app only takes a wallet of its own, and it holds one.
  const canAdd = !isStandalone() || !accounts.some(({ kind }) => kind === 'device');
  const add = () => {
    onDone();
    openModal({ name: 'connect-wallet', props: { adding: true } });
  };
  const addContent = (
    <>
      <span><Plus size={20} aria-hidden="true" /></span>
      {t('accounts.add')}
    </>
  );

  return (
    <>
      {active && (
        <div className="account-active">
          <WalletKind account={active} />
          <ChatIdentityLine address={active.address} />
        </div>
      )}
      <div className="account-others">
        {menu ? others.map((account) => (
          <DropdownMenuItem
            key={account.address}
            className="account-row"
            disabled={!!pending}
            onSelect={async (event) => {
              event.preventDefault();
              if (await switchTo(account)) onDone();
            }}
          >
            <AccountRowContent address={account.address} pending={account.address === pending}>
              <WalletText account={account} />
            </AccountRowContent>
          </DropdownMenuItem>
        )) : (
          <ul aria-label={t('accounts.title')}>
            {others.map((account) => (
              <AccountRow
                key={account.address}
                address={account.address}
                pending={account.address === pending}
                disabled={!!pending}
                onSelect={async () => { if (await switchTo(account)) onDone(); }}
              >
                <WalletText account={account} />
              </AccountRow>
            ))}
          </ul>
        )}
        <SwitchStatus accounts={accounts} pending={pending} problem={problem} />
        {canAdd && menu && (
          <DropdownMenuItem className="account-add" disabled={!!pending} onSelect={add}>
            {addContent}
          </DropdownMenuItem>
        )}
        {canAdd && !menu && (
          <button type="button" className="account-add" disabled={!!pending} onClick={add}>
            {addContent}
          </button>
        )}
      </div>
    </>
  );
};

export default AccountList;
