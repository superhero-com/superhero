import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Copy } from 'lucide-react';
import { SuperheroApi } from '@/api/backend';
import { formatAddress } from '@/utils/address';
import AddressAvatar from '@/components/AddressAvatar';
import AccountOwnedTokens from '@/components/Account/AccountOwnedTokens';
import AccountCreatedToken from '@/components/Account/AccountCreatedToken';
import AccountTrades from '@/components/Account/AccountTrades';
import AccountPortfolio from '@/components/Account/AccountPortfolio';
import { DiscoveryNav } from '@/features/discovery/Story';
import '@/features/discovery/Ranks.css';
import '../UserProfile.css';

const tabs = {
  owned: 'held', created: 'created', transactions: 'activity', portfolio: 'portfolio',
};
const AccountDetails = () => {
  const { address = '' } = useParams();
  const { t } = useTranslation('discovery');
  const [params, setParams] = useSearchParams();
  const [copied, setCopied] = useState('');
  const tab = params.get('tab') || 'owned';
  const account = useQuery({
    queryKey: ['public-account', address],
    queryFn: () => SuperheroApi.getAccount(address),
    enabled: !!address,
  });
  const label = account.data?.chain_name || account.data?.public_name;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(address);
    } catch { setCopied('error'); }
  };
  return (
    <div className="story-page rank-page">
      <DiscoveryNav />
      <header className="account-cover">
        <div className="strip-art strip-art--hold" aria-hidden />
        <AddressAvatar address={address} size={76} borderRadius="50%" />
        <span className="story-label">{t('public')}</span>
        <h1>
          {label && label !== address ? label : formatAddress(address, 6)}
        </h1>
        <button type="button" className="account-copy" title={t('copyAddress')} onClick={copy}>
          <Copy size={15} />
          <bdi>{address}</bdi>
          {copied === address && t('copied')}
          {copied === 'error' && t('retry')}
        </button>
        <Link className="story-go" to={`/users/${address}`}>
          {t('profile')}
          <ArrowUpRight size={16} />
        </Link>
      </header>
      <div className="story-tabs">
        {Object.entries(tabs).map(([id, name]) => (
          <button type="button" key={id} aria-pressed={id === tab} onClick={() => setParams({ tab: id })}>{t(name)}</button>
        ))}
      </div>
      <div key={address} className="account-body">
        {tab === 'transactions' && <AccountTrades address={address} tab={tab} />}
        {tab === 'created' && <AccountCreatedToken address={address} tab={tab} />}
        {tab === 'portfolio' && <AccountPortfolio address={address} />}
        {!['transactions', 'created', 'portfolio'].includes(tab) && <AccountOwnedTokens address={address} tab="owned" />}
      </div>
    </div>
  );
};

export default AccountDetails;
