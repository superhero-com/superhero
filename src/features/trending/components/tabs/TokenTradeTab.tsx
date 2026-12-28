import type { TokenDto } from '@/api/generated/models/TokenDto';
import TokenCandlestickChart from '@/components/charts/TokenCandlestickChart';
import PriceDataFormatter from '@/features/shared/components/PriceDataFormatter';
import { cn } from '@/lib/utils';
import { toOptionalFiniteNumber } from '@/utils/number';
import { ArrowDown, ArrowUpRight } from 'lucide-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import TokenCandlestickChartSkeleton from '../Skeletons/TokenCandlestickChartSkeleton';

type TokenTradeTabProps = {
  token?: TokenDto | null;
  isLoading?: boolean;
  isTokenPending?: boolean;
  onBuy: () => void;
  onSell: () => void;
};

const ChangePill = ({ token }: { token?: TokenDto | null }) => {
  const pct = toOptionalFiniteNumber(token?.performance?.past_24h?.current_change_percent);
  if (pct === null) return null;
  const isPositive = pct > 0;
  const isNegative = pct < 0;
  return (
    <span className={cn(
      'inline-flex items-center gap-1 text-xs font-semibold tabular-nums',
      isPositive ? 'text-green-400' : '',
      isNegative ? 'text-red-400' : '',
      !isPositive && !isNegative ? 'text-white/60' : '',
    )}
    >
      {isPositive ? <ArrowUpRight className="h-3.5 w-3.5" /> : null}
      {isNegative ? <ArrowDown className="h-3.5 w-3.5" /> : null}
      <span>
        {Math.abs(pct).toFixed(2)}
        %
      </span>
    </span>
  );
};

export const TokenTradeTab = ({
  token,
  isLoading = false,
  isTokenPending = false,
  onBuy,
  onSell,
}: TokenTradeTabProps) => {
  const { t } = useTranslation('trending');
  const performanceStatus = React.useMemo(() => ([
    { id: 'past_24h' as const, name: t('tradeTab.today') },
    { id: 'past_7d' as const, name: t('tradeTab.7days') },
    { id: 'past_30d' as const, name: t('tradeTab.30days') },
    { id: 'all_time' as const, name: t('tradeTab.allTime') },
  ].map((range) => {
    const p = token?.performance?.[range.id];
    const direction = String(p?.current_change_direction || '');
    const pct = toOptionalFiniteNumber(p?.current_change_percent);
    const isUp = pct !== null ? pct > 0 : (direction === 'up' || direction === 'positive');
    const isDown = pct !== null ? pct < 0 : (direction === 'down' || direction === 'negative');
    const changePercent = pct !== null
      ? `${pct.toFixed(2)}%`
      : '--';
    return {
      ...range,
      isUp,
      isDown,
      changePercent,
    };
  })), [token, t]);

  if (!token) {
    return (
      <div className="px-4 py-8 text-center text-white/60">
        {t('tradeTab.noTokenSelected')}
      </div>
    );
  }

  return (
    <div className="community-mobile-trade">
      <div className="community-orders">
        <button type="button" onClick={onBuy}>{t('tradeTab.buy')}</button>
        <button type="button" onClick={onSell}>{t('tradeTab.sell')}</button>
      </div>
      {/* Price header */}
      <div className="pt-2">
        <div className="community-metrics">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="text-xs text-white/60">{t('tradeTab.price')}</div>
              <ChangePill token={token} />
            </div>
            {token?.price_data ? (
              <PriceDataFormatter
                priceData={token.price_data}
                className="text-sm font-semibold"
                symbolTextClassName="text-2xl font-bold"
                fiatPriceTextClassName="text-xs"
              />
            ) : (
              <div className="text-3xl font-bold">—</div>
            )}
          </div>

          {/* Stats */}
          <div className="community-highs">
            <div>
              <div className="text-[10px] text-white/60">{t('tradeTab.high24h')}</div>
              {token?.performance?.past_24h?.high ? (
                <PriceDataFormatter
                  priceData={token?.performance?.past_24h?.high}
                  symbolTextClassName="text-xs"
                  hideFiatPrice
                  hideSymbol
                />
              ) : (
                <div className="text-xs font-semibold text-white/70">—</div>
              )}
            </div>
            <div>
              <div className="text-[10px] text-white/60">{t('tradeTab.allTimeHigh')}</div>
              {token?.performance?.all_time?.high ? (
                <PriceDataFormatter
                  priceData={token?.performance?.all_time?.high}
                  symbolTextClassName="text-xs"
                  hideFiatPrice
                  hideSymbol
                />
              ) : (
                <div className="text-xs font-semibold text-white/70">—</div>
              )}
            </div>
            <div>
              <div className="text-[10px] text-white/60">{t('tradeTab.low24h')}</div>
              {token?.performance?.past_24h?.low ? (
                <PriceDataFormatter
                  priceData={token?.performance?.past_24h?.low}
                  symbolTextClassName="text-xs"
                  hideFiatPrice
                  hideSymbol
                />
              ) : (
                <div className="text-xs font-semibold text-white/70">—</div>
              )}
            </div>
            <div>
              <div className="text-[10px] text-white/60">{t('tradeTab.allTimeLow')}</div>
              {token?.performance?.all_time?.low ? (
                <PriceDataFormatter
                  priceData={token?.performance?.all_time?.low}
                  hideFiatPrice
                  hideSymbol
                  className="text-xs font-semibold"
                />
              ) : (
                <div className="text-xs font-semibold text-white/70">—</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Chart */}
      <div className="mt-4">
        {(() => {
          if (isLoading && !token?.sale_address) {
            return <TokenCandlestickChartSkeleton boilerplate={isTokenPending} />;
          }
          if (token?.sale_address) {
            return <TokenCandlestickChart token={token} height={window.innerHeight * 0.4} className="w-full" noBackground />;
          }
          return null;
        })()}
      </div>

      {/* Performance row */}
      <div className="px-4 pt-3">
        <div className="flex items-center justify-between gap-4 overflow-x-auto">
          {performanceStatus.map((s) => (
            <div key={s.id} className="flex flex-col items-center min-w-[68px]">
              <div className="text-[10px] text-white/60 mb-1">{s.name}</div>
              <div className={cn(
                'text-sm font-semibold tabular-nums',
                !token?.performance ? 'text-white/40' : '',
                s.isUp ? 'text-green-400' : '',
                s.isDown ? 'text-red-400' : '',
                (!s.isUp && !s.isDown) ? 'text-white/60' : '',
              )}
              >
                {s.changePercent}
              </div>
            </div>
          ))}
        </div>
      </div>

    </div>
  );
};
