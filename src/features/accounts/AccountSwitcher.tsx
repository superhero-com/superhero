import { lazy, Suspense, useState } from 'react';
import { useSetAtom } from 'jotai';
import { Check, FileKey2, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { useChainName } from '@/hooks/useChainName';
import type { BrowserAccount } from './browser-accounts';
import ChatIdentityLine from './ChatIdentityLine';
import { accountSwitcherOpenAtom } from './state';
import { useAccountSwitch } from './useAccountSwitch';
import { useSeedSource } from './useChatIdentity';
import './accounts.css';

const ChatSetupDialog = lazy(() => import('@/features/nostr-link/ChatSetupDialog'));

const AccountRow = ({
  account, active, pending, disabled, onSelect,
}: {
  account: BrowserAccount;
  active: boolean;
  pending: boolean;
  disabled: boolean;
  onSelect: () => void;
}) => {
  const { t } = useTranslation('common');
  const { address, kind } = account;
  const { chainName } = useChainName(address);
  const seed = useSeedSource(address);
  const wallet = kind === 'device' ? seed : kind;
  const shortAddress = `${address.slice(0, 6)}…${address.slice(-3)}`;
  return (
    <li>
      <button
        type="button"
        className="account-row"
        aria-current={active || undefined}
        aria-busy={pending || undefined}
        disabled={disabled}
        onClick={onSelect}
      >
        <AddressAvatar address={address} size={40} />
        <span className="account-row__text">
          <strong>{chainName || <bdi>{shortAddress}</bdi>}</strong>
          <span>
            {chainName && <bdi>{shortAddress}</bdi>}
            {chainName && wallet && wallet !== 'unknown' && ' · '}
            {wallet && wallet !== 'unknown' && t(`accounts.kind.${wallet}`)}
          </span>
          <ChatIdentityLine address={address} />
        </span>
        {active && <Check size={20} aria-hidden="true" />}
        {pending && <LoaderCircle size={20} className="account-row__wait" aria-hidden="true" />}
      </button>
    </li>
  );
};

const AccountSwitcher = () => {
  const { t } = useTranslation('common');
  const setOpen = useSetAtom(accountSwitcherOpenAtom);
  const {
    accounts, activeAccount, pending, problem, switchTo,
  } = useAccountSwitch();
  const [importing, setImporting] = useState(false);
  const waiting = accounts.some(({ address, kind }) => address === pending && kind !== 'device');

  // Takes the place of the list, and comes back to it with the imported account in it.
  if (importing) {
    return (
      <Suspense fallback={null}>
        <ChatSetupDialog
          address={activeAccount}
          step="import"
          stored={null}
          linkedNpub={null}
          anyWallet
          onStep={() => {}}
          onClose={() => setImporting(false)}
        />
      </Suspense>
    );
  }

  return (
    <Dialog open onOpenChange={setOpen}>
      <DialogContent overlayClassName="z-[1199]" className="account-sheet">
        <DialogTitle className="text-xl">{t('accounts.title')}</DialogTitle>
        <DialogDescription className={accounts.length > 1 ? '' : 'sr-only'}>
          {t('accounts.hint')}
        </DialogDescription>
        <ul>
          {accounts.map((account) => (
            <AccountRow
              key={account.address}
              account={account}
              active={account.address === activeAccount}
              pending={account.address === pending}
              disabled={!!pending}
              onSelect={async () => { if (await switchTo(account)) setOpen(false); }}
            />
          ))}
        </ul>
        <button
          type="button"
          className="account-import"
          disabled={!!pending}
          onClick={() => setImporting(true)}
        >
          <FileKey2 size={20} aria-hidden="true" />
          {t('chatKey.import')}
        </button>
        <p role="status" className="account-sheet__status">{waiting && t('accounts.confirm')}</p>
        {problem && (
          <p role="alert" className="account-sheet__problem">
            {t(`accounts.problem.${problem.reason}`, {
              address: `${problem.address.slice(0, 6)}…${problem.address.slice(-3)}`,
            })}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default AccountSwitcher;
