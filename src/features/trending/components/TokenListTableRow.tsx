import { TokenDto } from '@/api/generated/models/TokenDto';
import { Badge } from '@/components/ui/badge';
import { PriceDataFormatter } from '@/features/shared/components';
import { toAe } from '@/utils/bondingCurve';
import { isNonEnglishToken, tokenCollectionLabel } from '@/utils/collection';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FollowCommunity } from '@/features/welcome/FollowCommunity';
import { Save } from '@/features/manifesto/Saved';
import { Link, useNavigate } from 'react-router-dom';
import { Decimal } from '../../../libs/decimal';
import { trackLinkOpen } from '../../../lib/journey';
import { formatAmount, holderCount } from './TokenRanking/ranking';
import { TokenLineChart } from './TokenLineChart';

interface TokenListTableRowProps {
  token: TokenDto;
  useCollectionRank?: boolean;
  rank: number;
  showCollectionColumn?: boolean;
}

const PercentChange = ({
  percent,
  direction,
}: {
  percent?: number | null;
  direction?: string | null;
}) => {
  if (percent == null) {
    return <span className="text-white/30 text-xs tabular-nums">—</span>;
  }
  if (percent === 0) {
    return <span className="text-xs text-white/60 tabular-nums">0%</span>;
  }
  const isUp = direction ? direction === 'up' : percent >= 0;
  const formatted = Math.abs(percent) < 0.01 ? '<0.01' : Decimal.from(Math.abs(percent)).prettify(2);
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${
        isUp ? 'text-emerald-400' : 'text-red-400'
      }`}
    >
      <span className="text-[9px]">{isUp ? '▲' : '▼'}</span>
      {formatted}
      %
    </span>
  );
};

const TokenListTableRow = ({
  token,
  useCollectionRank = false,
  rank,
  showCollectionColumn = true,
}: TokenListTableRowProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tokenAddress = useMemo(() => token.address, [token.address]);
  const collectionRank = useCollectionRank ? (token as any).collection_rank : rank;
  const saleAddress = useMemo(
    () => token.sale_address || tokenAddress,
    [token.sale_address, tokenAddress],
  );

  const perf24h = token.performance?.past_24h;
  const perf7d = token.performance?.past_7d;
  const perf30d: any = token.performance?.past_30d;
  const volume = perf30d?.volume ? Decimal.from(perf30d.volume) : null;

  const tokenHref = `/trends/tokens/${encodeURIComponent(token.name || token.address)}`;
  const tokenLabel = token.name || token.symbol || token.address;
  const showCollectionBadge = showCollectionColumn && isNonEnglishToken(token);
  const collectionLabelText = showCollectionBadge ? tokenCollectionLabel(token) : '';

  const handleRowClick = useCallback(
    (event: React.MouseEvent<HTMLTableRowElement>) => {
      if ((event.target as HTMLElement).closest('a, button')) return;
      if (event.metaKey || event.ctrlKey) {
        trackLinkOpen(tokenHref);
        window.open(tokenHref, '_blank', 'noopener');
      } else if (event.shiftKey) {
        trackLinkOpen(tokenHref);
        window.open(tokenHref);
      } else {
        navigate(tokenHref);
      }
    },
    [navigate, tokenHref],
  );

  const handleRowAuxClick = useCallback(
    (event: React.MouseEvent<HTMLTableRowElement>) => {
      if ((event.target as HTMLElement).closest('a, button')) return;
      if (event.button === 1) {
        event.preventDefault();
        trackLinkOpen(tokenHref);
        window.open(tokenHref, '_blank', 'noopener');
      }
    },
    [tokenHref],
  );

  const holders = holderCount(token);
  const nameLink = (
    <Link to={tokenHref} className="ink-name" aria-label={t('common.aria.viewToken', { token: tokenLabel })}>
      <bdi>{`#${token.symbol || token.name}`}</bdi>
    </Link>
  );
  const follow = <FollowCommunity compact name={token.name || token.symbol || ''} />;
  const bookmark = (
    <Save kind="trends" id={token.name || token.address} label={`#${token.symbol || tokenLabel}`} />
  );

  return (
    <>
      {/* Mobile compact card row — 4 columns: rank | name+MC | price+30d% | chart */}
      <tr
        className="mobile-only-card relative"
        onClick={handleRowClick}
        onAuxClick={handleRowAuxClick}
      >
        {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
        <td className="cell-fake" />

        {/* Rank */}
        <td className="cell cell-rank py-3 align-middle text-white/40 text-xs font-semibold text-center">
          {bookmark}
          <span className="sr-only">{collectionRank}</span>
        </td>

        {/* Name + Market Cap */}
        <td className="cell cell-name py-3 pl-2 pr-1 align-middle">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="text-[13px] font-bold text-white truncate">
              {nameLink}
            </div>
            {follow}
            {showCollectionBadge && (
              <Badge
                variant="secondary"
                className="shrink-0 bg-white/10 text-white/70 text-[9px] font-medium px-1.5 py-0 rounded-full border-0"
              >
                {collectionLabelText}
              </Badge>
            )}
          </div>
          <div className="text-[11px] text-white/40 mt-0.5 tabular-nums">
            <PriceDataFormatter
              bignumber
              hideFiatPrice
              watchPrice={false}
              priceData={token.market_cap_data}
            />
          </div>
        </td>

        {/* Price + 30d % */}
        <td className="cell cell-price py-3 px-2 align-middle text-right">
          <div className="text-[12px] font-semibold text-white tabular-nums">
            <PriceDataFormatter
              hideFiatPrice
              watchPrice={false}
              priceData={token.price_data}
            />
          </div>
          <div className="mt-0.5">
            <PercentChange
              percent={perf30d?.current_change_percent}
              direction={perf30d?.current_change_direction}
            />
          </div>
        </td>

        {/* All Time chart */}
        <td className="cell cell-chart py-3 pl-1 pr-3 align-middle text-right">
          {saleAddress && (
            <div className="flex justify-end">
              <TokenLineChart saleAddress={saleAddress} height={40} width={64} interval="all-time" />
            </div>
          )}
        </td>
      </tr>

      {/* Desktop row: Safari-safe — no overlay links, no row transforms */}
      <tr
        className="bctsl-token-list-table-row"
        onClick={handleRowClick}
        onAuxClick={handleRowAuxClick}
      >
        {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
        <td className="cell-fake" />

        {/* Rank */}
        <td className="cell cell-rank pl-3 pr-4">
          <div className="text-sm font-semibold text-white/40 tabular-nums">{collectionRank}</div>
        </td>

        {/* Token Name + Avatar + Buy */}
        <td className="cell cell-name px-3">
          <div className="flex items-center gap-2.5">
            {bookmark}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="token-name text-sm font-bold text-white truncate">
                  {nameLink}
                </div>
                {follow}
              </div>
              {holders && (
                <div className="ink-holders">
                  {t('social:home.holders')}
                  {' · '}
                  {formatAmount(holders, true)}
                </div>
              )}
              {token.name && token.symbol && token.name !== token.symbol && (
                <div className="text-[11px] text-white/40 truncate leading-3 mt-0.5">
                  {`#${token.name}`}
                </div>
              )}
            </div>
          </div>
        </td>

        {/* Collection */}
        {showCollectionColumn && (
          <td className="cell cell-collection px-3">
            {showCollectionBadge && (
              <Badge
                variant="secondary"
                className="bg-white/10 text-white/70 text-[11px] font-medium px-2 py-0.5 rounded-full border-0"
              >
                {collectionLabelText}
              </Badge>
            )}
          </td>
        )}

        {/* Price */}
        <td className="cell cell-price px-3 text-right">
          <div className="text-sm font-semibold tabular-nums text-white">
            <PriceDataFormatter hideFiatPrice priceData={token.price_data} />
          </div>
        </td>

        {/* 24h % change */}
        <td className="cell cell-change24h px-3 text-right">
          <PercentChange
            percent={perf24h?.current_change_percent}
            direction={perf24h?.current_change_direction}
          />
        </td>

        {/* 7d % change */}
        <td className="cell cell-change7d px-3 text-right">
          <PercentChange
            percent={perf7d?.current_change_percent}
            direction={perf7d?.current_change_direction}
          />
        </td>

        {/* 30d % change */}
        <td className="cell cell-change30d px-3 text-right">
          <PercentChange
            percent={perf30d?.current_change_percent}
            direction={perf30d?.current_change_direction}
          />
        </td>

        {/* Market Cap */}
        <td className="cell cell-market-cap px-3 text-right">
          <div className="text-sm text-white/80 tabular-nums">
            <PriceDataFormatter bignumber hideFiatPrice priceData={token.market_cap_data} />
          </div>
        </td>

        {/* Volume (7d) */}
        <td className="cell cell-volume px-3 text-right">
          <div className="text-sm text-white/70 tabular-nums">{volume ? volume.shorten() : '—'}</div>
        </td>

        {/* Circulating Supply */}
        <td className="cell cell-supply px-3 text-right">
          <div className="text-sm text-white/70 tabular-nums">
            {Decimal.from(toAe(token.total_supply)).shorten()}
          </div>
        </td>

        {/* Sparkline Chart */}
        <td className="cell cell-chart pr-2 pr-md-4 align-middle">
          {tokenAddress && (
            <div className="flex justify-end items-center">
              <TokenLineChart saleAddress={saleAddress} height={40} interval="all-time" />
            </div>
          )}
        </td>

        <td className="cell cell-link" aria-hidden="true" />
      </tr>
    </>
  );
};

export default TokenListTableRow;
