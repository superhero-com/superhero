import type { ReactNode } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import { shortNpub } from '@/features/chat/identity/recovery-file';
import { useChainName } from '@/hooks/useChainName';
import type { BrowserAccount } from './browser-accounts';
import ChatIdentityLine from './ChatIdentityLine';
import { useChatIdentity, useSeedSource } from './useChatIdentity';

export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-3)}`;

/** The .chain name of a wallet, or its short address. */
const useWalletName = (address: string) => useChainName(address).chainName || shortAddress(address);

/** What opens this wallet: a passkey, a browser extension… */
export const WalletKind = ({ account: { address, kind } }: { account: BrowserAccount }) => {
  const { t } = useTranslation('common');
  const seed = useSeedSource(address);
  const wallet = kind === 'device' ? seed : kind;
  return wallet && wallet !== 'unknown' ? <span>{t(`accounts.kind.${wallet}`)}</span> : null;
};

/** A wallet: its name, what opens it, and the chat account it is linked to. */
export const WalletText = ({
  account, chat = true,
}: { account: BrowserAccount; chat?: boolean }) => (
  <>
    <strong><bdi>{useWalletName(account.address)}</bdi></strong>
    <WalletKind account={account} />
    {chat && <ChatIdentityLine address={account.address} />}
  </>
);

/** A chat account: its key, what the key is made from, and the wallet it is linked to. */
export const ChatText = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const identity = useChatIdentity(address);
  const name = useWalletName(address);
  if (identity.state !== 'known') {
    return (
      <>
        <strong>{t(`accounts.${identity.state}`)}</strong>
        <span>{name}</span>
      </>
    );
  }
  const { source, note } = identity;
  return (
    <>
      <strong><bdi>{shortNpub(identity.npub)}</bdi></strong>
      <span className="account-row__facts">
        {source && <span>{t(`accounts.source.${source}`)}</span>}
        {note && note !== 'unfinished' && <span>{t(`accounts.note.${note}`)}</span>}
        <span>
          {note === 'unfinished' ? t('accounts.note.unfinished') : t('accounts.linkedTo', { name })}
        </span>
      </span>
    </>
  );
};

/** The inside of an account row, for a button or a menu item. */
export const AccountRowContent = ({
  address, active = false, pending, children,
}: { address: string; active?: boolean; pending: boolean; children: ReactNode }) => (
  <>
    <AddressAvatar address={address} size={40} />
    <span className="account-row__text">{children}</span>
    {active && <Check size={20} aria-hidden="true" />}
    {pending && <LoaderCircle size={20} className="account-row__wait" aria-hidden="true" />}
  </>
);

export const AccountRow = ({
  address, active, pending, disabled, onSelect, children,
}: {
  address: string;
  active?: boolean;
  pending: boolean;
  disabled: boolean;
  onSelect: () => void;
  children: ReactNode;
}) => (
  <li>
    <button
      type="button"
      className="account-row"
      aria-current={active || undefined}
      aria-busy={pending || undefined}
      disabled={disabled}
      onClick={onSelect}
    >
      <AccountRowContent address={address} active={active} pending={pending}>
        {children}
      </AccountRowContent>
    </button>
  </li>
);
