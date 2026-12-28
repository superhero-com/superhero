/* eslint-disable */
import * as Dialog from '@radix-ui/react-dialog';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DexTokenDto } from '../../../api/generated';
import {
  addSlippage, fromAettos, subSlippage, toAettos,
} from '../../../libs/dex';
import Spinner from '../../Spinner';
import { TriangleAlert, X } from 'lucide-react';
import { exactAmount, unitRate, isConversion } from './swapAmounts';
import { SwapCosts } from './SwapCosts';
import { formatPriceImpact } from '@/libs/swapUtils';
import { RouteInfo } from '../types/dex';
import SwapRouteInfo from './SwapRouteInfo';

interface SwapConfirmationProps {
  show: boolean;
  onClose: () => void;
  onConfirm: () => void;
  tokenIn: DexTokenDto | null;
  tokenOut: DexTokenDto | null;
  amountIn: string;
  amountOut: string;
  isExactIn: boolean;
  slippagePct: number;
  deadlineMins: number;
  priceImpactPct: number | null;
  routeInfo: RouteInfo;
  tokens: DexTokenDto[];
  loading?: boolean;
  swapStep?: { current: number; total: number; label: string } | null;
}

export default function SwapConfirmation({
  show,
  onClose,
  onConfirm,
  tokenIn,
  tokenOut,
  amountIn,
  amountOut,
  isExactIn,
  slippagePct,
  deadlineMins,
  priceImpactPct,
  routeInfo,
  tokens,
  loading = false,
  swapStep = null,
}: SwapConfirmationProps) {
  const { t } = useTranslation();
  const warningId = useId();
  if (!show || !tokenIn || !tokenOut) return null;
  const convert = isConversion(tokenIn.address, tokenOut.address);
  const received = isExactIn ? routeInfo.routerAmountOut || amountOut : amountOut;

  const minReceivedText = (() => {
    if (convert || !isExactIn || !received) return null;
    const min = fromAettos(subSlippage(toAettos(received, tokenOut.decimals), slippagePct), tokenOut.decimals);
    return `${exactAmount(min)} ${tokenOut.symbol}`;
  })();

  const maxSoldText = (() => {
    if (convert || isExactIn || !amountIn) return null;
    const max = fromAettos(addSlippage(toAettos(amountIn, tokenIn.decimals), slippagePct), tokenIn.decimals);
    return `${exactAmount(max)} ${tokenIn.symbol}`;
  })();

  // The quote's impact is negative for a trade that moves the price: judge it by its size.
  const impact = convert || priceImpactPct == null ? null : Math.abs(priceImpactPct);
  const highImpact = impact != null && impact > 10;

  return (
    <Dialog.Root open={show} onOpenChange={onClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/90 backdrop-blur-xl z-[1000]" />
        <Dialog.Content className="exchange-confirm fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-[rgba(20,20,28,0.98)] text-white border border-white/10 rounded-2xl p-4 w-[420px] max-w-[90vw] max-h-[85vh] overflow-y-auto backdrop-blur-[20px] shadow-[0_20px_60px_rgba(0,0,0,0.6)] z-[1000] outline-none">

          {/* Header */}
          <div className="flex justify-between items-center mb-3">
            <Dialog.Title className="font-bold text-base m-0">
              {t(convert ? 'dex.lab.reviewConvert' : 'dex.swapConfirmation.confirmSwap')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label={t('common.buttons.close')} className="p-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-white cursor-pointer text-sm leading-none">
                <X size={17} aria-hidden />
              </button>
            </Dialog.Close>
          </div>

          <Dialog.Description className="exchange-review-note">
            {t(convert ? 'dex.wrapCard.exactConversion' : 'dex.lab.receipt')}
          </Dialog.Description>
          <div className="exchange-receipt">
            <div>
              <span>{t('dex.swapCard.pay')}</span>
              <bdi><strong>{exactAmount(amountIn)}</strong> {tokenIn.symbol}</bdi>
            </div>
            <div>
              <span>{t('dex.swapCard.receive')} {!convert && <small>({t('dex.swapCard.estimated')})</small>}</span>
              <bdi><strong>{exactAmount(received)}</strong> {tokenOut.symbol}</bdi>
            </div>
          </div>
          {!convert && (
            <div className="bg-white/[0.05] border border-white/10 rounded-xl p-3 mb-3 space-y-1.5 text-[12px]">
              <div className="flex justify-between text-white/60">
                <span>{t('dex.swapConfirmation.rate')}</span>
                <span className="text-white">1 {tokenIn.symbol} ≈ {unitRate(received, amountIn)} {tokenOut.symbol}</span>
              </div>
              <div className="flex justify-between text-white/60">
                <span>{t('dex.swapConfirmation.inverse')}</span>
                <span className="text-white">1 {tokenOut.symbol} ≈ {unitRate(amountIn, received)} {tokenIn.symbol}</span>
              </div>
              {impact != null && (
                <div className="flex justify-between text-white/60">
                  <span>{t('dex.priceImpact')}</span>
                  <span className={`font-semibold ${impact > 10 ? 'text-red-400' : impact > 5 ? 'text-[#ffb86b]' : 'text-green-400'}`}>
                    {formatPriceImpact(impact)}
                  </span>
                </div>
              )}
              {isExactIn && minReceivedText && (
                <div className="flex justify-between text-white/60">
                  <span>{t('dex.swapConfirmation.minReceived')}</span>
                  <span className="text-white">{minReceivedText}</span>
                </div>
              )}
              {!isExactIn && maxSoldText && (
                <div className="flex justify-between text-white/60">
                  <span>{t('dex.swapConfirmation.maxSold')}</span>
                  <span className="text-white">{maxSoldText}</span>
                </div>
              )}
              <div className="flex justify-between text-white/60">
                <span>{t('dex.lab.limit')}</span>
                <span className="text-white">{slippagePct}%</span>
              </div>
              <div className="flex justify-between text-white/60">
                <span>{t('dex.swapConfirmation.deadline')}</span>
                <span className="text-white">{t('dex.swapConfirmation.minutesShort', { count: deadlineMins })}</span>
              </div>
              <details className="exchange-path">
                <summary>{t('dex.swapRouteInfo.route')}</summary>
                <dl>
                  <SwapRouteInfo
                    routeInfo={routeInfo}
                    tokens={tokens}
                    tokenIn={tokenIn}
                    tokenOut={tokenOut}
                  />
                </dl>
              </details>
            </div>
          )}
          <SwapCosts tokenIn={tokenIn} tokenOut={tokenOut} amount={amountIn} route={routeInfo} tokens={tokens} />
          {highImpact && (
            <div id={warningId} className="text-red-400 text-[12px] bg-red-400/10 border border-red-400/20 rounded-xl p-3 mb-3 flex items-start gap-2">
              <TriangleAlert size={18} aria-hidden className="shrink-0" />
              <span className="opacity-90">{t('dex.swapConfirmation.highPriceImpactWarning')}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex gap-2">
            <button
              onClick={onClose}
              disabled={loading}
              className={`flex-1 px-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.05] text-white text-sm font-semibold transition-all duration-200 ${
                loading ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-white/[0.08]'
              }`}
            >
              {t('dex.settings.cancel')}
            </button>
            <button
              onClick={onConfirm}
              disabled={loading}
              aria-describedby={highImpact ? warningId : undefined}
              className={`flex-[2] px-4 py-2.5 rounded-xl border-none text-white text-sm font-bold transition-all duration-200 flex items-center justify-center gap-2 ${
                loading
                  ? 'bg-white/10 cursor-not-allowed'
                  : 'bg-[#1161FE] shadow-[0_6px_20px_rgba(17,97,254,0.35)] cursor-pointer hover:-translate-y-0.5 active:translate-y-0'
              }`}
            >
              {loading ? (
                <>
                  <Spinner className="w-4 h-4" />
                  {swapStep
                    ? t('dex.swapConfirmation.swapStep', { label: swapStep.label, current: swapStep.current, total: swapStep.total })
                    : t('dex.swapConfirmation.swapping')}
                </>
              ) : t('dex.swapConfirmation.confirmOnWallet')}
            </button>
          </div>

        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
