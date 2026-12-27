import { createTokenDetailsAtom, transactionTypeAtom } from '@/atoms/transactionConfirmAtom';
import FractionFormatter from '@/features/shared/components/FractionFormatter';
import LivePriceFormatter from '@/features/shared/components/LivePriceFormatter';
import { formatTradeUnits } from '@/features/trending/libs/exactTokenTradeQuote';
import type { TradeConfirmation } from '@/features/trending/libs/submittedTokenOrder';
import { LaunchAmount, useLaunchUsd } from '@/features/trending/components/LaunchAmount';
import { TransactionConfirmDetailRow } from '@/features/trending/components/TransactionConfirmDetailRow';
import { Decimal } from '@/libs/decimal';
import { formatFractionalPrice } from '@/utils/common';
import { COIN_SYMBOL } from '@/utils/constants';
import { useAtomValue } from 'jotai';
import { Trans, useTranslation } from 'react-i18next';
import { IconWallet } from '../../icons';
import AeButton from '../AeButton';

interface TransactionConfirmModalProps {
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
}

const TradeTransactionConfirm = ({
  onConfirm,
  onCancel,
  onClose,
  tradeConfirmation,
}: TransactionConfirmModalProps & { tradeConfirmation: TradeConfirmation }) => {
  const { t } = useTranslation();
  const { order, step } = tradeConfirmation;
  const token = order.symbol ? `#${order.symbol}` : order.tokenAddress;
  const tokens = `${formatTradeUnits(order.tokenAmount, order.decimals)} ${token}`;
  const aeLimit = `${formatTradeUnits(order.aeLimit)} ${COIN_SYMBOL}`;
  let title = t('common.modals.transactionConfirm.confirmSell');
  if (step === 'approval') title = t('common.transactionNotification.approveTokenSpending');
  if (step === 'buy') title = t('common.modals.transactionConfirm.confirmBuy');

  return (
    <div className="w-full max-w-md mx-auto space-y-4">
      <h2 className="text-lg font-semibold text-white">{title}</h2>
      <div className="divide-y divide-white/5">
        {step === 'approval' ? (
          <p className="py-3 text-sm text-white/80">
            <Trans
              t={t}
              i18nKey={tradeConfirmation.allowance > order.tokenAmount
                ? 'common.modals.transactionConfirm.lowerSaleLimit'
                : 'common.modals.transactionConfirm.allowSaleToSpend'}
              values={{
                from: `${formatTradeUnits(tradeConfirmation.allowance, order.decimals)} ${token}`,
                to: tokens,
              }}
              components={{ amount: <bdi className="break-all text-white" /> }}
            />
          </p>
        ) : (
          <>
            <TransactionConfirmDetailRow label={t(step === 'buy'
              ? 'common.modals.transactionConfirm.youReceive'
              : 'common.modals.transactionConfirm.youSpend')}
            >
              <bdi className="break-all">{tokens}</bdi>
            </TransactionConfirmDetailRow>
            <TransactionConfirmDetailRow label={t(step === 'buy'
              ? 'common.modals.transactionConfirm.maximumSpend'
              : 'common.modals.transactionConfirm.minimumReturn')}
            >
              <bdi className="break-all">{aeLimit}</bdi>
            </TransactionConfirmDetailRow>
            <TransactionConfirmDetailRow label={t('dex.allowedSlippage')}>
              {`${order.slippage}%`}
            </TransactionConfirmDetailRow>
          </>
        )}
      </div>
      <div className="flex flex-col gap-2 pt-2">
        <AeButton
          variant="primary"
          onClick={() => { onConfirm(); onClose(); }}
          size="md"
          fullWidth
          style={{ background: '#1161FE' }}
        >
          {t(step === 'approval' ? 'common.modals.transactionConfirm.allowUseOfToken' : 'dex.placeOrder')}
        </AeButton>
        <AeButton
          variant="secondary"
          onClick={() => { onCancel(); onClose(); }}
          size="md"
          fullWidth
        >
          {t('common.buttons.cancel')}
        </AeButton>
      </div>
    </div>
  );
};

const DefaultTransactionConfirm = ({
  onConfirm,
  onCancel,
  onClose,
}: TransactionConfirmModalProps) => {
  const { t } = useTranslation();
  const handleConfirm = () => {
    onConfirm();
    onClose();
  };

  const handleCancel = () => {
    onCancel();
    onClose();
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="text-center mb-6">
        <h2 className="text-xl font-semibold text-white">{t('common.modals.transactionConfirm.confirmTransaction')}</h2>
      </div>

      <div className="text-center space-y-4 sm:space-y-6 py-4">
        <div className="flex justify-center">
          <IconWallet className="w-12 h-12 text-indigo-400" />
        </div>

        <div className="space-y-3">
          <p className="text-sm text-gray-300 leading-relaxed">
            {t('common.modals.transactionConfirm.checkWalletPrompt')}
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:gap-3 pt-2">
          <AeButton
            variant="primary"
            onClick={handleConfirm}
            size="md"
            fullWidth
            className="text-sm sm:text-base"
            style={{ background: '#1161FE' }}
          >
            {t('common.modals.transactionConfirm.confirmInWallet')}
          </AeButton>
          <AeButton
            variant="secondary"
            onClick={handleCancel}
            size="md"
            fullWidth
            className="text-sm sm:text-base"
          >
            {t('common.buttons.cancel')}
          </AeButton>
        </div>
      </div>
    </div>
  );
};

const CreateTokenTransactionConfirm = ({
  onConfirm,
  onCancel,
  onClose,
}: TransactionConfirmModalProps) => {
  const { t } = useTranslation();
  const details = useAtomValue(createTokenDetailsAtom);
  const usd = useLaunchUsd();

  const handleConfirm = () => { onConfirm(); onClose(); };
  const handleCancel = () => { onCancel(); onClose(); };

  const hasInitialBuy = details?.inputMode === 'AE'
    ? Number(details.aeAmount || 0) > 0
    : Number(details?.tokenAmount || 0) > 0;

  return (
    <div className="w-full max-w-md mx-auto space-y-4">
      <h2 className="text-lg font-semibold text-white">{t('common.modals.transactionConfirm.confirmTokenCreation')}</h2>

      {/* Token identity box */}
      <div className="flex items-center gap-3 px-4 py-3 border border-white/10 rounded-md bg-white/[0.03]">
        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#ff6b6b] to-[#4ecdc4] flex items-center justify-center text-white font-bold text-sm shrink-0">
          {details?.tokenName?.[0] ?? '?'}
        </div>
        <div>
          <div className="text-white font-semibold text-base leading-tight">
            {details?.tokenName ?? '—'}
          </div>
          <div className="text-white/50 text-xs mt-0.5">{t('common.modals.transactionConfirm.newToken')}</div>
        </div>
      </div>

      {/* Initial buy section */}
      {hasInitialBuy && (
        <div className="space-y-0 divide-y divide-white/5 border border-white/10 rounded-md px-4">
          <h3 className="text-xs font-semibold text-white/50 uppercase tracking-wider pt-3 pb-2">
            {t('common.modals.transactionConfirm.initialBuy')}
          </h3>

          {details?.inputMode === 'AE' ? (
            <>
              <TransactionConfirmDetailRow label={t('common.modals.transactionConfirm.youSpend')}>
                <span className="flex items-center gap-1">
                  <FractionFormatter
                    fractionalPrice={formatFractionalPrice(Decimal.from(details.aeAmount ?? 0))}
                  />
                  &nbsp;
                  {COIN_SYMBOL}
                </span>
              </TransactionConfirmDetailRow>
              {details.estimatedTokens && !details.estimatedTokens.isZero && (
                <TransactionConfirmDetailRow label={t('common.modals.transactionConfirm.youReceiveApprox')}>
                  <span className="flex items-center gap-1">
                    <FractionFormatter
                      fractionalPrice={formatFractionalPrice(details.estimatedTokens)}
                    />
                    &nbsp;
                    {`#${details.tokenName}`}
                  </span>
                </TransactionConfirmDetailRow>
              )}
            </>
          ) : (
            <>
              <TransactionConfirmDetailRow label={t('common.modals.transactionConfirm.youReceive')}>
                <span className="flex items-center gap-1">
                  <FractionFormatter
                    fractionalPrice={formatFractionalPrice(Decimal.from(details?.tokenAmount ?? 0))}
                  />
                  &nbsp;
                  {details?.tokenName && `#${details.tokenName}`}
                </span>
              </TransactionConfirmDetailRow>
              {details?.estimatedCost && !details.estimatedCost.isZero && (
                <TransactionConfirmDetailRow label={t('common.modals.transactionConfirm.estimatedCostApprox')}>
                  <LivePriceFormatter
                    aePrice={details.estimatedCost}
                    watchPrice={false}
                  />
                </TransactionConfirmDetailRow>
              )}
            </>
          )}
          <TransactionConfirmDetailRow label={t('common.launch.network')}>
            {details?.networkFee !== undefined
              ? <LaunchAmount units={details.networkFee} usd={usd} />
              : t('common.launch.walletFee')}
          </TransactionConfirmDetailRow>
          {details?.costUnits !== undefined && details.networkFee !== undefined && (
            <TransactionConfirmDetailRow label={t('common.launch.sum')}>
              <LaunchAmount units={details.costUnits + details.networkFee} usd={usd} />
            </TransactionConfirmDetailRow>
          )}
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-col gap-2 pt-2">
        <AeButton
          variant="primary"
          onClick={handleConfirm}
          size="md"
          fullWidth
          style={{ background: '#1161FE' }}
        >
          {t('common.modals.transactionConfirm.confirmInWallet')}
        </AeButton>
        <AeButton
          variant="secondary"
          onClick={handleCancel}
          size="md"
          fullWidth
        >
          {t('common.buttons.cancel')}
        </AeButton>
      </div>
    </div>
  );
};

const TransactionConfirmModal = ({
  tradeConfirmation, ...props
}: TransactionConfirmModalProps & { tradeConfirmation?: TradeConfirmation }) => {
  const transactionType = useAtomValue(transactionTypeAtom);

  if (tradeConfirmation) {
    return <TradeTransactionConfirm {...props} tradeConfirmation={tradeConfirmation} />;
  }
  if (transactionType === 'create-token') {
    return <CreateTokenTransactionConfirm {...props} />;
  }
  return <DefaultTransactionConfirm {...props} />;
};

export default TransactionConfirmModal;
