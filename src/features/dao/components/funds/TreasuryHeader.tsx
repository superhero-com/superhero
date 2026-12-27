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
};

export const TreasuryHeader = ({
  token, creating, openCount, total,
}: HeaderProps) => {
  const { t } = useTranslation('dao');
  const { t: common, i18n } = useTranslation('common');
  const balance = treasuryBalance(token);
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
          {formatAmount(balance)}
          {balance && <span>AE</span>}
        </div>
        {!creating && (
          <dl className="fund-counts">
            <div>
              <dt>
                <People size={18} aria-hidden="true" />
                {t('voting.page.holders')}
              </dt>
              <dd>{token.holders_count?.toLocaleString(i18n.language) ?? '—'}</dd>
            </div>
            <div>
              <dt>
                <Vote size={18} aria-hidden="true" />
                {t('voting.page.openVotes')}
              </dt>
              <dd data-testid="dao-open-votes">{openCount ?? '—'}</dd>
            </div>
            <div>
              <dt>
                <Paper size={16} aria-hidden="true" />
                {t('voting.page.allVotes')}
              </dt>
              <dd>{total ?? '—'}</dd>
            </div>
          </dl>
        )}
      </div>
    </header>
  );
};
