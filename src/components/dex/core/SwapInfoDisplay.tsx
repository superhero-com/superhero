import { useId, useState } from 'react';
import { ChevronDown, Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DexTokenDto } from '../../../api/generated';
import { useDex } from '../../../hooks';
import SwapRouteInfo from './SwapRouteInfo';
import { fromAettos, subSlippage, toAettos } from '../../../libs/dex';
import { formatPriceImpact } from '../../../libs/swapUtils';
import { unitRate, exactAmount, previewAmount } from './swapAmounts';
import { RouteInfo } from '../types/dex';

interface Props {
  tokenIn: DexTokenDto | null;
  tokenOut: DexTokenDto | null;
  amountIn: string;
  amountOut: string;
  routeInfo: RouteInfo;
  tokens: DexTokenDto[];
  onSettings: () => void;
}

const SwapInfoDisplay = ({
  tokenIn, tokenOut, amountIn, amountOut, routeInfo, tokens, onSettings,
}: Props) => {
  const { t } = useTranslation('dex');
  const { slippagePct, deadlineMins } = useDex();
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  if (!tokenIn || !tokenOut || !Number(amountIn) || !Number(amountOut)) return null;
  const minimum = fromAettos(
    subSlippage(toAettos(routeInfo.routerAmountOut || amountOut, tokenOut.decimals), slippagePct),
    tokenOut.decimals,
  );
  const fullMinimum = exactAmount(minimum, 6);
  const shortMinimum = previewAmount(minimum);
  const rate = unitRate(routeInfo.routerAmountOut || amountOut, amountIn);
  const impact = routeInfo.priceImpact;
  const shownImpact = impact == null ? '—' : formatPriceImpact(impact);
  return (
    <div className="swap-quote">
      <div className="swap-quote__rate">
        <span><bdi>{`1 ${tokenIn.symbol} ≈ ${rate} ${tokenOut.symbol}`}</bdi></span>
        <button type="button" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>
          {t('swapCard.details')}
          <ChevronDown aria-hidden="true" />
        </button>
      </div>
      <div className="swap-quote__essentials">
        <div>
          <span>{t('minimumReceived')}</span>
          <strong title={fullMinimum}>
            <bdi>
              {expanded ? fullMinimum : shortMinimum}
              {' '}
              <small>{tokenOut.symbol}</small>
            </bdi>
          </strong>
        </div>
        <div>
          <span>{t('lab.limit')}</span>
          <button type="button" onClick={onSettings}>
            {slippagePct}
            %
            <Settings2 aria-hidden="true" />
            <span className="sr-only">{t('swap.swapSettings')}</span>
          </button>
        </div>
      </div>
      <p className="exchange-minimum">{t('lab.protect')}</p>
      {!expanded && impact != null && Math.abs(impact) > 5 && (
        <p className="exchange-alert">
          {t('priceImpact')}
          {' '}
          <strong>{shownImpact}</strong>
        </p>
      )}
      {expanded && (
        <dl className="swap-quote__details" id={detailsId}>
          <div>
            <dt>{t('priceImpact')}</dt>
            <dd className={impact != null && Math.abs(impact) > 5 ? 'is-warning' : ''}>{shownImpact}</dd>
          </div>
          <SwapRouteInfo
            routeInfo={routeInfo}
            tokens={tokens}
            tokenIn={tokenIn}
            tokenOut={tokenOut}
          />
          <div>
            <dt>{t('settings.transactionDeadline')}</dt>
            <dd>
              {deadlineMins}
              {' '}
              {t('swapCard.minutes')}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
};
export default SwapInfoDisplay;
