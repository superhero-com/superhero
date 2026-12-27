import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { SuperheroApi } from '@/api/backend';
import AddressAvatar from '@/components/AddressAvatar';
import {
  Bubble, Coin, Feed, People, Prize,
} from '@/components/layout/app-header/InkIcons';
import { useStatsPreference } from '@/hooks/useStatsPreference';
import { DiscoveryNav, Story } from './Story';
import {
  type Board, type Ranking, cacheOptions, loadRanking, tipRankings,
} from './activityData';
import './Ranks.css';
import './Activity.css';

const categories = [
  ['followers', People], ['received', Coin], ['replies', Bubble], ['sent', Prize], ['activity', Feed],
] as const;
const pageSize = 12;

function useRanking(board: Board) {
  const tips = board === 'sent' || board === 'received';
  const tipQuery = useQuery({
    ...cacheOptions,
    queryKey: ['social-leaders', 'tips'],
    queryFn: tipRankings,
    enabled: tips,
    select: (result) => result[board === 'sent' ? 'sent' : 'received'],
  });
  const otherQuery = useQuery({
    ...cacheOptions,
    queryKey: ['social-leaders', board],
    enabled: !tips,
    queryFn: ({ signal }) => loadRanking(tips ? 'followers' : board, signal),
  });
  return tips ? tipQuery : otherQuery;
}

const RankList = ({ board, data }: { board: Board; data: Ranking }) => {
  const { t, i18n } = useTranslation('common');
  const [limit, setLimit] = useState(pageSize);
  const rows = data.scores.slice(0, limit);
  const addresses = rows.map(({ address }) => address);
  const batches = useQueries({
    queries: Array.from({ length: Math.ceil(rows.length / pageSize) }, (_, index) => {
      const batch = addresses.slice(index * pageSize, (index + 1) * pageSize);
      return {
        ...cacheOptions,
        queryKey: ['leader-names', batch],
        queryFn: () => SuperheroApi.getProfilesByAddresses(batch, false),
      };
    }),
  });
  const names = new Map(batches.flatMap(({ data: profiles }) => (
    (profiles ?? []).map((item) => [item.address, item.public_name] as const)
  )));
  const tips = board === 'sent' || board === 'received';
  const copy = tips && data.limited ? 'recentTips' : board;
  const format = (value: number) => value.toLocaleString(i18n.language, {
    maximumSignificantDigits: 8,
  });
  let place = 0;
  return (
    <>
      <p className="pulse-scope">{t(`pulse.scope.${copy}`, { count: data.sample })}</p>
      {!rows.length && <p className="rank-empty" role="status">{t('pulse.empty')}</p>}
      <ol className="rank-list pulse-ranks">
        {rows.map(({ address, value, events }, index) => {
          if (!index || !value.eq(rows[index - 1].value)) place = index + 1;
          const name = names.get(address);
          const short = `${address.slice(0, 8)}…${address.slice(-5)}`;
          const score = format(value.toNumber());
          return (
            <li className="rank-row" key={address} data-place={place} value={place}>
              <Link to={`/users/${encodeURIComponent(address)}`} className="pulse-person">
                <span className="rank-number">{place}</span>
                <div className="rank-who">
                  <AddressAvatar address={address} size={42} />
                  <span>
                    <strong><bdi>{name && name !== address ? name : short}</bdi></strong>
                    <small dir="ltr">{name && name !== address ? short : t('discovery:profile')}</small>
                  </span>
                </div>
                <div className="pulse-track" aria-hidden>
                  <span style={{ width: `${value.div(rows[0].value).times(100).toNumber()}%` }} />
                </div>
                <div className="rank-figure">
                  <bdi dir="ltr" title={value.toFixed()}>{tips ? `${score} AE` : score}</bdi>
                  <small>{tips ? t('pulse.tipCount', { count: events }) : t(`pulse.units.${board}`)}</small>
                </div>
                <ArrowUpRight size={17} aria-hidden />
              </Link>
            </li>
          );
        })}
      </ol>
      {limit < data.scores.length && (
        <button className="story-button pulse-more" type="button" onClick={() => setLimit(limit + pageSize)}>
          {t('discovery:more')}
        </button>
      )}
    </>
  );
};

const CommunityLeaderboard = () => {
  const { t } = useTranslation('common');
  const [showStats] = useStatsPreference();
  const [params, setParams] = useSearchParams();
  const board = categories.find(([id]) => params.get('by') === id)?.[0] ?? 'followers';
  const query = useRanking(board);
  return (
    <main className="story-page pulse">
      <DiscoveryNav />
      <Story section={t('nav.leaderboard')} title={t('pulse.title')} intro={t('pulse.intro')} art="rank" />
      <div className="story-tabs pulse-tabs" role="group" aria-label={t('discovery:sort')}>
        {categories.map(([id, Icon]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === board}
            onClick={() => setParams({ by: id }, { replace: true, preventScrollReset: true })}
          >
            <Icon size={17} aria-hidden />
            {t(`pulse.categories.${id}`)}
          </button>
        ))}
      </div>
      {query.isPending && <p className="rank-empty" role="status">{t('discovery:loading')}</p>}
      {query.isError && (
        <div role="alert" className="pulse-error">
          {t('pulse.error')}
          <button type="button" className="story-button" onClick={() => query.refetch()}>{t('discovery:retry')}</button>
        </div>
      )}
      {query.data && <RankList key={board} board={board} data={query.data} />}
      {showStats && (
        <div className="story-actions">
          <Link to="/stats">
            {t('nav.stats')}
            <ArrowUpRight aria-hidden />
          </Link>
        </div>
      )}
    </main>
  );
};

export default CommunityLeaderboard;
