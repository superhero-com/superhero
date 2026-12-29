import { PairTransactionDto } from '@/api/generated/models/PairTransactionDto';
import { Button } from '@/components/ui/button';
import { useAeSdk } from '@/hooks';
import BigNumber from 'bignumber.js';
import {
  ArrowLeftRight, ArrowRight, ChevronDown, Clock, Copy, ExternalLink, Minus, Plus,
} from 'lucide-react';
import moment from 'moment';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import './TransactionCard.scss';

interface TransactionCardProps {
  transaction: PairTransactionDto;
}

/* --- Small reusable copy pill with feedback --- */
const CopyPill: React.FC<{
  text: string;
  icon?: React.ReactNode;
  label: string;
  className?: string;
}> = ({
  text,
  icon,
  label,
  className,
}) => {
  const { t } = useTranslation('common');
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        } catch {
          /* No-op */
        }
      }}
      className={[
        'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-mono',
        'transition-colors hover:bg-accent/10',
        copied ? 'border-green-500/40 text-green-600' : 'border-border text-muted-foreground',
        className || '',
      ].join(' ')}
      title={text}
      aria-label={`${t('actions.copy')} ${label}`}
    >
      {icon ?? <Copy className="h-3.5 w-3.5" />}
      <span className="truncate">{label}</span>
      {copied && <span className="ml-1 text-[10px] font-semibold">{t('buttons.copied')}</span>}
    </button>
  );
};

export const TransactionCard: React.FC<TransactionCardProps> = ({ transaction }) => {
  const { t } = useTranslation('dex');
  const { activeNetwork } = useAeSdk();

  const method = transaction.tx_type || '';
  const removing = method.includes('remove');
  const isLiquidityTransaction = method.includes('liquidity');
  const { pair } = transaction;
  let title = method;
  if (method.includes('swap')) title = t('dexLayout.swap.label');
  else if (isLiquidityTransaction) title = t(removing ? 'poolRemove.title' : 'poolAdd.title');

  const hasSwapInfo = !!transaction.swap_info
    && (transaction.swap_info.amount0In !== '0'
      || transaction.swap_info.amount1In !== '0'
      || transaction.swap_info.amount0Out !== '0'
      || transaction.swap_info.amount1Out !== '0');

  const formatTimestamp = (iso: string) => {
    const date = new Date(iso);
    const now = moment();
    const diffDays = now.diff(date, 'days');
    return diffDays >= 1 ? moment(date).format('DD/MM/YYYY') : moment(date).fromNow();
  };

  const formattedExactTime = useMemo(
    () => moment(transaction.created_at).format('YYYY-MM-DD HH:mm:ss'),
    [transaction.created_at],
  );

  const formatTokenAmount = (amount: string, decimals: number) => (
    new BigNumber(amount).shiftedBy(-decimals).precision(8).toFormat()
  );

  const ActionIcon = isLiquidityTransaction ? Plus : ArrowLeftRight;
  const variant = removing ? 'is-withdrawal' : '';

  return (
    <article className={`dex-transaction-card ${variant} ${isLiquidityTransaction ? 'is-liquidity' : ''}`}>
      <div className="transaction-overview">
        <div className="transaction-identity">
          <span className="transaction-mark" aria-hidden="true">
            {removing ? <Minus /> : <ActionIcon />}
          </span>
          <div>
            <h4>{title}</h4>
            <p>
              <bdi>
                {pair.token0.symbol}
                {' '}
                /
                {' '}
                {pair.token1.symbol}
              </bdi>
            </p>
          </div>
        </div>
        {hasSwapInfo && (
          <div className="transaction-amounts" aria-label={t('transactions.swapDetails')}>
            <div>
              <span>{t('transactions.input')}</span>
              {transaction.swap_info.amount0In !== '0' && (
                <strong>
                  {formatTokenAmount(
                    transaction.swap_info.amount0In,
                    transaction.pair.token0.decimals,
                  )}
                  <small>{transaction.pair.token0.symbol}</small>
                </strong>
              )}
              {transaction.swap_info.amount1In !== '0' && (
                <strong>
                  {formatTokenAmount(
                    transaction.swap_info.amount1In,
                    transaction.pair.token1.decimals,
                  )}
                  <small>{transaction.pair.token1.symbol}</small>
                </strong>
              )}
            </div>
            <ArrowRight className="transaction-amount-divider" aria-hidden="true" />
            <div>
              <span>{t('transactions.output')}</span>
              {transaction.swap_info.amount0Out !== '0' && (
                <strong>
                  {formatTokenAmount(
                    transaction.swap_info.amount0Out,
                    transaction.pair.token0.decimals,
                  )}
                  <small>{transaction.pair.token0.symbol}</small>
                </strong>
              )}
              {transaction.swap_info.amount1Out !== '0' && (
                <strong>
                  {formatTokenAmount(
                    transaction.swap_info.amount1Out,
                    transaction.pair.token1.decimals,
                  )}
                  <small>{transaction.pair.token1.symbol}</small>
                </strong>
              )}
            </div>
          </div>
        )}
        {transaction.pair_mint_info && (
          <div className="transaction-amounts" aria-label={title}>
            <div>
              <span>
                {transaction.pair.token0.symbol}
                {' '}
                {t('transactions.amount')}
              </span>
              <strong>
                {formatTokenAmount(
                  transaction.pair_mint_info.amount0,
                  transaction.pair.token0.decimals,
                )}
                <small>{transaction.pair.token0.symbol}</small>
              </strong>
            </div>
            <Plus className="transaction-amount-divider" aria-hidden="true" />
            <div>
              <span>
                {transaction.pair.token1.symbol}
                {' '}
                {t('transactions.amount')}
              </span>
              <strong>
                {formatTokenAmount(
                  transaction.pair_mint_info.amount1,
                  transaction.pair.token1.decimals,
                )}
                <small>{transaction.pair.token1.symbol}</small>
              </strong>
            </div>
          </div>
        )}
        <time className="transaction-time" dateTime={transaction.created_at} title={formattedExactTime}>
          <Clock aria-hidden="true" />
          {formatTimestamp(transaction.created_at)}
        </time>
      </div>
      <details className="transaction-details">
        <summary>
          {t('swapCard.details')}
          <ChevronDown aria-hidden="true" />
        </summary>
        <div className="transaction-detail-content">
          <small className="transaction-method">{method}</small>
          {transaction.account_address && (
            <div className="transaction-wallet">
              <span>{t('transactionExplorer.accountAddress')}</span>
              <CopyPill text={transaction.account_address} label={transaction.account_address} />
            </div>
          )}
          <a href={`/defi/explore/pools/${pair.address}`}>{t('positionsCard.viewPool')}</a>
          {transaction.pair_mint_info && <span className="transaction-method">{transaction.pair_mint_info.type}</span>}
          <time dateTime={transaction.created_at}>{formattedExactTime}</time>
          <div className="transaction-copy-actions">
            <CopyPill
              text={transaction.tx_hash}
              label={`${transaction.tx_hash.slice(0, 6)}...${transaction.tx_hash.slice(-4)}`}
            />
            <CopyPill
              text={transaction.pair.address}
              label={`${transaction.pair.address.slice(0, 6)}...${transaction.pair.address.slice(-4)}`}
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (activeNetwork?.explorerUrl) {
                window.open(`${activeNetwork.explorerUrl}/transactions/${transaction.tx_hash}`, '_blank');
              }
            }}
            className="transaction-explorer"
            aria-label={t('transactions.openInExplorer')}
          >
            <ExternalLink aria-hidden="true" />
            aescan
          </Button>
        </div>
      </details>
    </article>
  );
};
