import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, ChevronDown } from 'lucide-react';
import { SuperheroApi } from '@/api/backend';
import AddressAvatar from '@/components/AddressAvatar';
import {
  Bubble, Chart, Coin, Feed, People, Prize, Trophy,
} from '@/components/layout/app-header/InkIcons';
import { postDetailPath } from '@/features/notifications/notificationNavigation';
import { CreatorPreview } from './CreatorPreview';
import './Story.css';
import {
  type Board, type Ranking, cacheOptions, loadRanking, tipRankings,
} from './activityData';
import './Ranks.css';
import './Activity.css';

const Traders = lazy(() => import('../trending/views/LeaderboardView'));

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

type ListProps = { board: Board; data: Ranking; compact: boolean };

const RankList = ({ board, data, compact }: ListProps) => {
  const { t, i18n } = useTranslation('common');
  const [limit, setLimit] = useState(pageSize);
  const rows = data.scores.slice(0, compact ? 4 : limit);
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
      {(!compact || board !== 'followers') && (
        <p className="pulse-scope">{t(`pulse.scope.${copy}`, { count: data.sample })}</p>
      )}
      {!rows.length && <p className="rank-empty" role="status">{t('pulse.empty')}</p>}
      <ol className="rank-list pulse-ranks">
        {rows.map(({
          address, value, events, discussion,
        }, index) => {
          if (!index || !value.eq(rows[index - 1].value)) place = index + 1;
          const name = names.get(address);
          const short = `${address.slice(0, 8)}…${address.slice(-5)}`;
          const score = format(value.toNumber());
          return (
            <li className="rank-row" key={address} data-place={place} value={place}>
              <Link to={`/users/${encodeURIComponent(address)}`} className="pulse-person">
                <span className="rank-number">{place}</span>
                <div className="rank-who">
                  <AddressAvatar address={address} size={compact ? 32 : 42} />
                  <span>
                    <strong><bdi>{name && name !== address ? name : short}</bdi></strong>
                    {!compact && <small dir="ltr">{name && name !== address ? short : t('discovery:profile')}</small>}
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
              {!compact && !discussion && <CreatorPreview address={address} />}
              {!compact && discussion && (
                <Link className="discover-thread" to={postDetailPath(discussion)}>
                  <Bubble size={15} aria-hidden />
                  {t('discover.thread')}
                  <ArrowUpRight size={14} aria-hidden />
                </Link>
              )}
            </li>
          );
        })}
      </ol>
      {!compact && limit < data.scores.length && (
        <button className="story-button pulse-more" type="button" onClick={() => setLimit(limit + pageSize)}>
          {t('discovery:more')}
        </button>
      )}
    </>
  );
};

const RankedCreators = ({ board, compact }: { board: Board; compact: boolean }) => {
  const { t } = useTranslation('common');
  const query = useRanking(board);
  if (query.isPending) return <p className="rank-empty" role="status">{t('discovery:loading')}</p>;
  return (
    <>
      {query.isError && (
        <div role="alert" className="pulse-error">
          {t('pulse.error')}
          <button type="button" className="story-button" onClick={() => query.refetch()}>{t('discovery:retry')}</button>
        </div>
      )}
      {query.data && <RankList key={board} board={board} data={query.data} compact={compact} />}
    </>
  );
};

export const LeaderPreview = () => {
  const { t } = useTranslation('common');
  const [board, setBoard] = useState<Board>('followers');
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set('view', 'leaderboard');
  next.set('by', board);
  const path = `/trends/tokens?${next}`;
  return (
    <section className="discover-panel discover-leaders story-page pulse">
      <header>
        <h2>
          <Link to={path}>
            <Trophy size={22} aria-hidden />
            {t('nav.leaderboard')}
          </Link>
        </h2>
        <div className="discover-select">
          <select
            aria-label={t('discovery:sort')}
            value={board}
            onChange={(event) => setBoard(event.target.value as Board)}
          >
            {categories.map(([id]) => <option key={id} value={id}>{t(`pulse.categories.${id}`)}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden />
        </div>
      </header>
      <RankedCreators board={board} compact />
      <Link className="discover-more" to={path}>
        {t('discover.allRanks')}
        <ArrowRight aria-hidden size={16} />
      </Link>
    </section>
  );
};

const CommunityLeaderboard = () => {
  const { t } = useTranslation('common');
  const [params, setParams] = useSearchParams();
  const by = params.get('by');
  const traders = by === 'traders';
  const board = categories.find(([id]) => by === id)?.[0] ?? 'followers';
  const change = (id: Board | 'traders') => {
    const next = new URLSearchParams(params);
    next.set('by', id);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  return (
    <section className="story-page pulse discover-board">
      <header className="discover-strip">
        <div>
          <h2>{traders ? t('discovery:traders') : t('pulse.title')}</h2>
          <p>{traders ? t('discovery:leaderIntro') : t('pulse.intro')}</p>
        </div>
        <div aria-hidden className="strip-art strip-art--rank" />
      </header>
      <div className="story-tabs pulse-tabs" role="group" aria-label={t('discovery:sort')}>
        {categories.map(([id, Icon]) => (
          <button key={id} type="button" aria-pressed={!traders && id === board} onClick={() => change(id)}>
            <Icon size={17} aria-hidden />
            {t(`pulse.categories.${id}`)}
          </button>
        ))}
        <button type="button" aria-pressed={traders} onClick={() => change('traders')}>
          <Chart size={17} aria-hidden />
          {t('discovery:traders')}
        </button>
      </div>
      {traders ? (
        <Suspense fallback={<p role="status">{t('discovery:loading')}</p>}>
          <Traders />
        </Suspense>
      ) : <RankedCreators board={board} compact={false} />}
      <div className="story-actions">
        <Link to="/trends/accounts">
          {t('discovery:accounts')}
          <ArrowUpRight aria-hidden />
        </Link>
      </div>
    </section>
  );
};

export default CommunityLeaderboard;
