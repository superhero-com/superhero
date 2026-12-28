import { useTranslation } from 'react-i18next';
import { CONFIG } from '@/config';
import type { DexTokenDto } from '@/api/generated';
import { Decimal } from '@/libs/decimal';
import { fromAettos } from '@/libs/dex';
import type { RouteInfo } from '../types/dex';

interface Props {
  routeInfo: RouteInfo;
  tokens: DexTokenDto[];
  tokenIn: DexTokenDto;
  tokenOut: DexTokenDto;
}

const SwapRouteInfo = ({
  routeInfo, tokens, tokenIn, tokenOut,
}: Props) => {
  const { t } = useTranslation('dex');
  const routeLabel = (address: string) => {
    if (address === 'AE') return 'AE';
    if (address === CONFIG.DEX_WAE) return 'WAE';
    return [tokenIn, tokenOut, ...tokens].find((token) => token.address === address)?.symbol
      || `${address.slice(0, 6)}…${address.slice(-4)}`;
  };
  const labels = routeInfo.path.map(routeLabel);
  if (tokenIn.is_ae && labels[0] !== 'AE') labels.unshift('AE');
  if (tokenOut.is_ae && labels[labels.length - 1] !== 'AE') labels.push('AE');
  const reserveAmount = (amount: string, address: string) => {
    const decimals = [tokenIn, tokenOut, ...tokens]
      .find((token) => token.address === address)?.decimals;
    if (decimals === undefined && address !== CONFIG.DEX_WAE) return '—';
    return Decimal.from(fromAettos(amount, decimals ?? 18)).prettify(4);
  };
  return (
    <>
      <div>
        <dt>{t('swapRouteInfo.route')}</dt>
        <dd><bdi>{labels.join(' → ')}</bdi></dd>
      </div>
      {routeInfo.reserves?.map((reserve) => (
        <div key={`${reserve.token0}-${reserve.token1}`}>
          <dt>{t('swapCard.reserves')}</dt>
          <dd>
            <bdi>{`${reserveAmount(reserve.reserve0, reserve.token0)} ${routeLabel(reserve.token0)}`}</bdi>
            <br />
            <bdi>{`${reserveAmount(reserve.reserve1, reserve.token1)} ${routeLabel(reserve.token1)}`}</bdi>
          </dd>
        </div>
      ))}
      {routeInfo.path.filter((address) => address !== 'AE').map((address) => (
        <div key={address}>
          <dt>{routeLabel(address)}</dt>
          <dd className="exchange-route-contract"><bdi>{address}</bdi></dd>
        </div>
      ))}
    </>
  );
};

export default SwapRouteInfo;
