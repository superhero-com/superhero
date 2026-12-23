import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import aeMark from '@/svg/aeternity-mark.svg';
import { Decimal } from '@/libs/decimal';
import { MAX_TRADE_INPUT_LENGTH } from '../libs/exactTokenTradeQuote';

interface TokenTradeAmountProps {
  value?: string;
  onChange: (value: string | undefined) => void;
  onFocus: () => void;
  symbol: string;
  ae: boolean;
  pay?: boolean;
  /** Undefined until it is known, which must not read as an empty wallet. */
  balance?: string;
  connected: boolean;
  disabled: boolean;
  insufficient?: boolean;
  fiat?: string;
}

const TokenTradeAmount = ({
  value, onChange, onFocus, symbol, ae, pay = false, balance, connected, disabled,
  insufficient = false, fiat,
}: TokenTradeAmountProps) => {
  const { t } = useTranslation('trending');
  const id = useId();
  const update = (raw: string) => {
    if (raw.length > MAX_TRADE_INPUT_LENGTH) return;
    const next = raw.replace(/,/g, '.');
    if (!/^\d*(?:\.\d*)?$/.test(next)) return;
    onChange(next || undefined);
  };
  const asset = ae ? 'AE' : `#${symbol}`;
  return (
    <div className={`trade-amount${insufficient ? ' has-error' : ''}`}>
      <label htmlFor={id}>
        {t(pay ? 'tradePanel.pay' : 'tradePanel.receive')}
        {!pay && (
        <span>
          {' '}
          {t('tradePanel.estimated')}
        </span>
        )}
      </label>
      <div className="trade-amount__main">
        <input
          id={id}
          aria-label={pay ? t('tradePanel.pay') : `${t('tradePanel.receive')} ${t('tradePanel.estimated')}`}
          type="text"
          inputMode="decimal"
          dir="ltr"
          placeholder="0.00"
          autoComplete="off"
          value={value ?? ''}
          disabled={disabled}
          aria-invalid={insufficient || undefined}
          onChange={(event) => update(event.target.value)}
          onFocus={onFocus}
        />
        <span className={`trade-asset${ae ? ' is-ae' : ''}`}>
          {ae && (
            <span className="trade-asset__icon" aria-hidden="true">
              <img src={aeMark} alt="" />
            </span>
          )}
          <bdi>{asset}</bdi>
        </span>
      </div>
      <div className="trade-amount__meta">
        <span>
          {pay && connected && (
            <>
              {t('tradePanel.available')}
              {' '}
              <bdi>{balance === undefined ? '—' : `${Decimal.from(balance).prettify()} ${asset}`}</bdi>
            </>
          )}
          {pay && !connected && t('tradePanel.balance')}
          {!pay && <bdi>{fiat || '—'}</bdi>}
        </span>
        {pay && connected && (
          <button
            type="button"
            disabled={disabled || balance === undefined || !Decimal.from(balance).gt(0)}
            onClick={() => {
              onFocus();
              if (balance) update(balance);
            }}
          >
            {t('tradePanel.max')}
          </button>
        )}
      </div>
    </div>
  );
};
export default TokenTradeAmount;
