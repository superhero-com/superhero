import { FollowCommunity } from '@/features/welcome/FollowCommunity';
import { ArrowRight } from 'lucide-react';
import { Tag } from '@/components/layout/app-header/InkIcons';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TokenDto } from '@/api/generated';
import { formatAmount, holderCount, tokenPrice } from '@/features/trending/components/TokenRanking/ranking';

const badges = [
  'bg-[#e6ff38] text-[#171423]',
  'bg-[#b991ff] text-[#171423]',
  'bg-[#65efef] text-[#171423]',
  'bg-[#ff82cc] text-[#171423]',
];

const TrendingRail = ({ items, loading }: { items: TokenDto[]; loading: boolean }) => {
  const { t } = useTranslation('social');
  return (
    <section className="rail-card" aria-labelledby="home-trends" aria-busy={loading}>
      <div className="flex items-center justify-between gap-2 pb-2">
        <h2 id="home-trends" className="text-lg font-semibold tracking-tight">{t('home.trending')}</h2>
        <Link className="flex items-center gap-1 text-xs font-medium text-[#8bb8ff] hover:underline" to="/trends/tokens?view=communities">
          {t('home.all')}
          <ArrowRight size={14} className="rtl:rotate-180" aria-hidden="true" />
        </Link>
      </div>
      {loading && <div className="h-56 rounded-xl bg-white/[.03] motion-safe:animate-pulse" />}
      {items.map((token, index) => {
        const label = token.symbol || token.name || token.address;
        const holders = holderCount(token);
        const price = tokenPrice(token);
        return (
          <div key={token.address} className="flex items-center gap-2">
            <Link
              className="ink-ticker min-w-0 flex-1 min-h-14 rounded-md py-2 hover:bg-white/5"
              to={`/trends/tokens/${encodeURIComponent(token.name || token.address || label)}`}
            >
              <span className={`grid size-9 shrink-0 place-items-center rounded-[7px] -skew-x-6 ${badges[index % badges.length]}`}>
                <Tag size={21} aria-hidden="true" />
              </span>
              <span className="contents">
                <bdi className="truncate text-sm font-semibold" title={label}>{`#${label}`}</bdi>
                {holders && (
                <span className="text-xs text-[var(--rail-muted)]">
                  {t('home.holders')}
                  {' · '}
                  <bdi dir="ltr">{formatAmount(holders, true)}</bdi>
                </span>
                )}
              </span>
              {price && (
              <span dir="ltr" className="truncate text-xs font-medium tabular-nums" title={`${price.toFixed()} AE`}>
                {formatAmount(price, true)}
                {' '}
                <small className="text-[var(--rail-muted)]">AE</small>
              </span>
              )}
            </Link>
            <FollowCommunity compact name={token.name || label} />
          </div>
        );
      })}
    </section>
  );
};

export default TrendingRail;
