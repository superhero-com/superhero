import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { FundGuide } from '@/features/dao/components/funds/FundGuide';
import { Bank } from '@/components/layout/app-header/InkIcons';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { formatAmount, treasuryBalance } from '../TokenRanking/ranking';
import { communityIdentity } from './identity';

export const CommunityFunds = ({ token, onVotes, onTreasury }: {
  token: TokenDto;
} & (
  { onVotes: () => void; onTreasury?: never } | { onVotes?: never; onTreasury: () => void }
)) => {
  const { t } = useTranslation('common');
  const { t: dao } = useTranslation('dao');
  const tag = token.symbol || token.name;
  const { topic } = communityIdentity(tag);
  const balance = treasuryBalance(token);
  const art = onTreasury && topic === 'music' ? 'concert' : 'treasury';
  return (
    <section className={`community-funds ${onTreasury ? 'compact' : 'expanded'}`}>
      <header>
        <img src={`/manifesto/${art}.webp`} alt="" />
        <h2>
          <Bank size={18} aria-hidden="true" />
          {t('community.fund')}
        </h2>
        <strong dir="ltr" title={balance?.toFixed()}>
          {formatAmount(balance)}
          {' '}
          {balance && <small>AE</small>}
        </strong>
      </header>
      <div>
        {onTreasury ? (
          <>
            <p>{t(`community.${topic}.ideas`)}</p>
            <button className="community-link" type="button" onClick={onTreasury}>
              {t('community.viewFund')}
              {' '}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </>
        ) : (
          <>
            <FundGuide tag={`#${tag}`} />
            <h3>{t('community.question')}</h3>
            <p>{t(`community.${topic}.ideas`)}</p>
            <footer>
              <button type="button" className="community-action" onClick={onVotes}>{t('community.viewVotes')}</button>
              <Link className="community-link" to={`/trends/dao/${token.sale_address}?create=1&kind=payout`}>
                {dao('voting.list.create')}
                {' '}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </footer>
            <Link to={`/trends/dao/${token.sale_address}`} className="fund-all">
              {t('funds.full')}
              {' '}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </>
        )}
      </div>
    </section>
  );
};
