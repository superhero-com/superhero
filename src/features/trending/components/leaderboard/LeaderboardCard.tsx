import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import { formatAddress } from '@/utils/address';
import { isRoiMeaningful, type LeaderboardItem, type LeaderboardMetric } from '../../api/leaderboard';

interface LeaderboardCardProps {
  rank: number;
  item: LeaderboardItem;
  timeframeLabel: string;
  metric: LeaderboardMetric;
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

const TrendLine = ({ line, label }: {line: [number, number][]; label: string}) => {
  const values = line.map((point) => point[1]).filter(Number.isFinite);
  if (values.length < 2) return <span className="rank-spark" />;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const last = values[values.length - 1];
  const points = values.map((v, i) => [(i * 138) / (values.length - 1) + 1, high === low ? 21 : 39 - ((v - low) * 36) / (high - low)].join(',')).join(' ');
  const info = `${label} · ${usd.format(values[0])} → ${usd.format(last)}`;
  return (
    <svg viewBox="0 0 140 42" role="img" className="rank-spark" aria-label={info} color={last < values[0] ? 'var(--rose)' : 'var(--ice)'}>
      <title>{info}</title>
      <polyline fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" points={points} />
    </svg>
  );
};

export const LeaderboardCard = ({
  rank, item, timeframeLabel, metric,
}: LeaderboardCardProps) => {
  const { t } = useTranslation('discovery');
  const values = {
    pnl: item.pnl_usd, aum: item.aum_usd, mdd: item.mdd_pct, roi: item.roi_pct,
  };
  const show = (key: LeaderboardMetric) => {
    const value = values[key];
    if (value == null || !Number.isFinite(value)) return '—';
    if (key === 'roi' && !isRoiMeaningful(Number(values.pnl), value)) return '—';
    if (key === 'roi' || key === 'mdd') return `${number.format(value)}%`;
    return usd.format(value);
  };
  const signed = metric === 'pnl' || metric === 'roi';
  const counts = {
    buys: item.buy_count,
    sells: item.sell_count,
    created: item.created_tokens_count,
    held: item.owned_trends_count,
  };
  return (
    <article className="rank-row" data-place={rank}>
      <div className="rank-core">
        <b className="rank-number" aria-label={`${t('rank')} ${rank}`}>{rank}</b>
        <Link to={`/users/${item.address}`} className="rank-who">
          <AddressAvatar address={item.address} size={42} borderRadius="50%" />
          <span>
            <strong>{item.chain_name || formatAddress(item.address, 6)}</strong>
            <small>
              {t('profile')}
              {' '}
              <ArrowUpRight size={13} />
            </small>
          </span>
        </Link>
        <TrendLine label={t('aum')} line={item.portfolio_value_usd_sparkline || []} />
        <div className="rank-figure">
          <small>
            {t(metric)}
            {' '}
            ·
            {' '}
            {timeframeLabel}
          </small>
          <bdi data-sign={signed ? Math.sign(values[metric] ?? 0) : undefined}>{show(metric)}</bdi>
        </div>
      </div>
      <details>
        <summary>
          {t('compare')}
          <ChevronDown size={15} />
        </summary>
        <dl>
          {(Object.keys(values) as LeaderboardMetric[]).map((key) => (
            <div key={key}>
              <dt>{t(key)}</dt>
              <dd><bdi>{show(key)}</bdi></dd>
            </div>
          ))}
          {(Object.keys(counts) as (keyof typeof counts)[]).map((key) => (
            <div key={key}>
              <dt>{t(key)}</dt>
              <dd>{counts[key]?.toLocaleString() ?? '—'}</dd>
            </div>
          ))}
        </dl>
        <Link to={`/trends/accounts/${item.address}`}>
          {t('pick')}
          {' '}
          <ArrowUpRight size={15} />
        </Link>
        <Link to={`/users/${item.address}?tab=portfolio`}>
          {t('seePortfolio')}
          {' '}
          <ArrowUpRight size={15} />
        </Link>
      </details>
    </article>
  );
};
