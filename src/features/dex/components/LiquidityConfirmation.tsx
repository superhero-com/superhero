import * as Dialog from '@radix-ui/react-dialog';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { exactAmount } from '@/components/dex/core/swapAmounts';
import Spinner from '@/components/Spinner';
import { depositMinimum } from '../utils/depositMinimum';
import { formatLiquidityValue } from '../utils/liquidityEstimate';
import { PoolNotice } from '../PoolGuide';
import { DexTokenDto } from '../../../api/generated';

interface LiquidityConfirmationProps {
  first?: boolean;
  show: boolean;
  onClose: () => void;
  onConfirm: () => void;
  tokenA: DexTokenDto | null;
  tokenB: DexTokenDto | null;
  amountA: string;
  amountB: string;
  slippagePct: number;
  deadlineMins: number;
  pairPreview: {
    ratioAinB?: string;
    ratioBinA?: string;
    sharePct?: string;
    lpMintEstimate?: string;
  } | null;
  loading: boolean;
  disabled?: boolean;
}

const LiquidityConfirmation = ({
  first = false,
  show,
  onClose,
  onConfirm,
  tokenA,
  tokenB,
  amountA,
  amountB,
  slippagePct,
  deadlineMins,
  pairPreview,
  loading,
  disabled = false,
}: LiquidityConfirmationProps) => {
  const { t } = useTranslation();
  if (!show || !tokenA || !tokenB) return null;
  const deposits = [{ token: tokenA, amount: amountA }, { token: tokenB, amount: amountB }];
  return (
    <Dialog.Root open={show} onOpenChange={onClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/80 backdrop-blur-lg z-[1000]" />
        <Dialog.Content className="exchange-confirm deposit-confirm">
          <header>
            <Dialog.Title>{t('dex.poolsGuide.review')}</Dialog.Title>
            <Dialog.Close aria-label={t('common.buttons.close')} disabled={loading}>
              <X aria-hidden size={20} />
            </Dialog.Close>
          </header>
          <Dialog.Description className="exchange-review-note">
            {t('dex.poolsGuide.lp')}
          </Dialog.Description>
          {deposits.map(({ token, amount }) => (
            <section key={token.address}>
              <strong>{token.symbol}</strong>
              <bdi className="exchange-route-contract">{token.address}</bdi>
              <dl>
                <div>
                  <dt>{t('dex.poolsGuide.spend')}</dt>
                  <dd>
                    <bdi>
                      {exactAmount(amount)}
                      {' '}
                      {token.symbol}
                    </bdi>
                  </dd>
                </div>
                <div>
                  <dt>{t('dex.poolsGuide.min')}</dt>
                  <dd>
                    <bdi>
                      {depositMinimum(amount, token.decimals, slippagePct)}
                      {' '}
                      {token.symbol}
                    </bdi>
                  </dd>
                </div>
              </dl>
            </section>
          ))}
          <dl>
            {pairPreview?.ratioBinA && pairPreview.ratioBinA !== '-' && (
              <div>
                <dt>{t('dex.liquidityConfirmation.exchangeRate')}</dt>
                <dd>
                  <bdi>
                    1
                    {tokenA.symbol}
                    {' '}
                    ≈
                    {formatLiquidityValue(pairPreview.ratioBinA)}
                    {' '}
                    {tokenB.symbol}
                  </bdi>
                </dd>
              </div>
            )}
            <div>
              <dt>{t('dex.poolAdd.share')}</dt>
              <dd>{pairPreview?.sharePct ? `${formatLiquidityValue(pairPreview.sharePct, 4)}%` : '—'}</dd>
            </div>
            <div>
              <dt>{t('dex.poolAdd.lpTokens')}</dt>
              <dd>{pairPreview?.lpMintEstimate ? formatLiquidityValue(pairPreview.lpMintEstimate) : '—'}</dd>
            </div>
            <div>
              <dt>{t('dex.poolAdd.slippage')}</dt>
              <dd>
                {slippagePct}
                %
              </dd>
            </div>
            <div>
              <dt>{t('dex.settings.transactionDeadline')}</dt>
              <dd>
                {deadlineMins}
                {' '}
                {t('dex.swapCard.minutes')}
              </dd>
            </div>
          </dl>
          <PoolNotice first={first} />
          <div className="deposit-actions">
            <Dialog.Close disabled={loading}>{t('dex.settings.cancel')}</Dialog.Close>
            <button type="button" onClick={onConfirm} disabled={disabled || loading}>
              {loading && <Spinner className="w-4 h-4" />}
              {t('common.buttons.confirmInWallet')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default LiquidityConfirmation;
