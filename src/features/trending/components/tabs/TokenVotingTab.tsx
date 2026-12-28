import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { PracticeVote } from '@/features/dao/components/funds/PracticeVote';
import VoteRulesCard from '@/features/dao/components/VoteRulesCard';
import TokenVoteCard from '@/features/dao/components/TokenVoteCard';
import VotesRetry from '@/features/dao/components/VotesRetry';
import { useDaoVotes } from '@/features/dao/hooks/useDaoVotes';
import '@/features/dao/components/daoVoting.css';

/** Open votes of the token's DAO on the token page, with links to the full DAO page. */
export const TokenVotingTab = ({ token, onDiscuss }: {
  token: TokenDto; onDiscuss?: () => void;
}) => {
  const { t: common } = useTranslation('common');
  const { t } = useTranslation('dao');
  const {
    votes, openCount, data, isLoading, isError, refetch, currentBlockHeight,
    missingCount, retryMissing, retryingMissing,
  } = useDaoVotes(token.sale_address);
  const daoPath = `/trends/dao/${token.sale_address}`;

  // Open votes first, then the latest closed ones, so the tab stays short.
  const shown = useMemo(() => {
    const open = votes.filter((v) => v.status === 'open');
    const closed = votes.filter((v) => v.status !== 'open');
    return [...open, ...closed].slice(0, Math.max(3, open.length));
  }, [votes]);

  const missingNote = missingCount > 0 && (
    <VotesRetry text={t('voting.list.someMissing')} onRetry={retryMissing} retrying={retryingMissing} />
  );

  let body;
  if (isLoading || (!data && !isError) || (data && currentBlockHeight == null)) {
    body = <div className="dao-v-empty dao-v-muted" role="status">{t('loading')}</div>;
  } else if (isError) {
    body = <VotesRetry text={t('voting.list.loadError')} onRetry={() => refetch()} />;
  } else if (votes.length === 0) {
    body = missingNote || (
      <div className="dao-v-empty">
        <p><strong>{t('voting.list.emptyTitle')}</strong></p>
        {onDiscuss && (
          <>
            <p>{common('community.question')}</p>
            <button type="button" className="community-action" onClick={onDiscuss}>
              {common('community.discuss')}
            </button>
          </>
        )}
      </div>
    );
  } else {
    body = (
      <ul className="dao-v-items">
        {shown.map((vote) => (
          <TokenVoteCard
            key={vote.address}
            vote={vote}
            saleAddress={token.sale_address}
            height={currentBlockHeight as number}
            tokenSupply={data?.tokenSupply}
            voteTimeout={data?.voteTimeout}
            tokenSymbol={token.symbol}
          />
        ))}
      </ul>
    );
  }

  return (
    <section className="dao-v" aria-labelledby="token-voting-title">
      <div className="dao-v-card">
        <div className="dao-v-tab-head">
          <div>
            <h2 id="token-voting-title">{t('voting.list.title')}</h2>
            {data && !missingCount && currentBlockHeight != null && <p className="dao-v-muted">{`${t('voting.page.openVotes')}: ${openCount}`}</p>}
          </div>
          <div className="dao-v-tab-actions">
            <Link to={`${daoPath}?create=1`} className="dao-v-chip">
              <Plus size={16} aria-hidden="true" />
              {t('voting.list.create')}
            </Link>
            <Link to={daoPath} className="dao-v-chip">
              {common('community.allVotes')}
            </Link>
          </div>
        </div>
        {body}
        <details className="fund-extra">
          <summary>{common('funds.learn')}</summary>
          <PracticeVote music={token.name?.toUpperCase() === 'MUSIC'} />
          <VoteRulesCard voteTimeout={data?.voteTimeout} />
        </details>
        {votes.length > 0 && missingNote}
      </div>
    </section>
  );
};
