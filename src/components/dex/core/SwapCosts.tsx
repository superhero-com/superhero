import BigNumber from 'bignumber.js';
import { useTranslation } from 'react-i18next';
import type { DexTokenDto } from '@/api/generated';
import { CONFIG } from '@/config';
import type { RouteInfo } from '../types/dex';

import { isConversion } from './swapAmounts';

// AedexV2Library.apply_fee uses 997/1000 of the amount entering EACH pair.
// Intermediate amounts are denominated in different assets. Never add them together.
function poolFees(amount: string, tokenIn: DexTokenDto, route: RouteInfo, tokens: DexTokenDto[]) {
  return route.path.slice(0, -1).map((address, i) => {
    const token = i === 0 ? tokenIn : tokens.find((item) => item.address === address);
    const wrapped = address === CONFIG.DEX_WAE;
    const decimals = token?.decimals ?? (wrapped ? 18 : undefined);
    const symbol = token?.symbol || (wrapped ? 'WAE' : undefined);
    const raw = route.hopInputs?.[i];
    if (!symbol || decimals == null || (i > 0 && !raw)) return null;
    const input = i === 0 ? new BigNumber(amount) : new BigNumber(raw!).shiftedBy(-decimals);
    if (!input.isFinite() || !input.gt(0)) return null;
    const fee = input.times('0.003');
    return `${fee.toFormat()} ${symbol}`;
  });
}

interface CostProps {
  tokenIn: DexTokenDto | null;
  tokenOut: DexTokenDto | null;
  amount: string;
  route?: RouteInfo;
  tokens: DexTokenDto[];
}

export const SwapCosts = ({
  tokenIn, tokenOut, amount, route, tokens,
}: CostProps) => {
  const { t } = useTranslation('dex');
  const convert = isConversion(tokenIn?.address, tokenOut?.address);
  const fees = route && tokenIn && !convert ? poolFees(amount, tokenIn, route, tokens) : [];
  let poolLabel = t('lab.each');
  if (convert) poolLabel = t('lab.noPool');
  else if (fees.length === 1) poolLabel = t('lab.direct');
  else if (fees.length > 1) poolLabel = t('lab.hops', { count: fees.length });
  return (
    <div className="exchange-costs">
      <dl>
        <div>
          <dt>{t('lab.poolFee')}</dt>
          <dd>{poolLabel}</dd>
        </div>
        {fees.length > 0 && (
          <div>
            <dt>{t('lab.included')}</dt>
            <dd>
              {fees.map((fee, index) => (
                <bdi key={route?.path[index]}>{fee || t('lab.each')}</bdi>
              ))}
            </dd>
          </div>
        )}
        <div>
          <dt>{t('lab.network')}</dt>
          <dd>{t('lab.walletFee')}</dd>
        </div>
      </dl>
      {tokenIn && !tokenIn.is_ae && !convert && <p>{t('lab.approval')}</p>}
    </div>
  );
};
