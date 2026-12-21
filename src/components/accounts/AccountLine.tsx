import React from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import AddressAvatar from '@/components/AddressAvatar';
import { useChainName } from '@/hooks/useChainName';

export const shortAddress = (address: string) => (address.length > 12
  ? `${address.slice(0, 6)}…${address.slice(-3)}`
  : address);

/** The name an account goes by: its .chain name, else its label on this device. */
export const useAccountName = (address: string, label?: string) => {
  const { t } = useTranslation('common');
  const { chainName } = useChainName(address);
  return chainName || label || t('accounts.account');
};

type AccountLineProps = {
  address: string;
  label?: string;
  size?: number;
  active?: boolean;
  className?: string;
};

/** Avatar, name and short address on one line. No balance, by design. */
export const AccountLine = ({
  address, label, size = 36, active = false, className = '',
}: AccountLineProps) => {
  const name = useAccountName(address, label);
  return (
    <span className={`flex min-w-0 items-center gap-3 ${className}`}>
      <AddressAvatar address={address} size={size} className="shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="truncate text-sm font-semibold text-[var(--standard-font-color)]">{name}</span>
        <span className="truncate font-mono text-xs text-[var(--light-font-color)]">{shortAddress(address)}</span>
      </span>
      {active && <Check className="h-4 w-4 shrink-0 text-[#5d88ff]" aria-hidden="true" />}
    </span>
  );
};
