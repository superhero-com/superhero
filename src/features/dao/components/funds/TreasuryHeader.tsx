import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { dollarAmount, useLaunchUsd } from '@/features/trending/components/LaunchAmount';
import { useTranslation } from 'react-i18next';
import {
  Bank, People, Vote, Paper,
} from '@/components/layout/app-header/InkIcons';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { formatAmount, treasuryBalance } from '@/features/trending/components/TokenRanking/ranking';
import './funds.css';

type HeaderProps = {
  token: TokenDto;
  creating: boolean;
  openCount?: number;
  total?: number;
  onShowProposals: (filter: 'open' | 'all') => void;
};

export const TreasuryHeader = ({
  token, creating, openCount, total, onShowProposals,
}: HeaderProps) => {
  const { t } = useTranslation('dao');
  const { t: common, i18n } = useTranslation('common');
  const balance = treasuryBalance(token);
  const usd = useLaunchUsd();
  const name = token.name || token.symbol;
  return (
    <header className={`fund-cover fund-cover--treasury${creating ? ' is-compact' : ''}`}>
      <img src="/manifesto/treasury.webp" alt="" fetchPriority="high" />
      <div>
        <h1>
          <Bank size={22} aria-hidden="true" />
          {common('funds.treasury', { tag: name })}
        </h1>
        <div className="fund-amount" dir="ltr" title={balance?.toFixed()}>
          <div>
            {formatAmount(balance)}
            {balance && <span>AE</span>}
          </div>
          {balance && usd && (
            <small>{`≈ ${dollarAmount(balance.times(usd).toNumber(), i18n.language)} USD`}</small>
          )}
        </div>
        {!creating && (
          <div className="fund-counts">
            <Link to={`/trends/tokens/${encodeURIComponent(name || token.sale_address)}?tab=holders`}>
              <People size={17} aria-hidden />
              <strong>{token.holders_count?.toLocaleString(i18n.language) ?? '—'}</strong>
              {' '}
              {t('voting.page.holders')}
              <ChevronRight size={14} aria-hidden />
            </Link>
            <button type="button" onClick={() => onShowProposals('open')}>
              <Vote size={17} aria-hidden />
              <strong data-testid="dao-open-votes">{openCount ?? '—'}</strong>
              {' '}
              {t('voting.page.openVotes')}
              <ChevronRight size={14} aria-hidden />
            </button>
            <button type="button" onClick={() => onShowProposals('all')}>
              <Paper size={16} aria-hidden />
              <strong>{total ?? '—'}</strong>
              {' '}
              {t('voting.page.allVotes')}
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
