import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  currencyRatesAtom, currencyRatesLastErrorAtAtom, currencyRatesUpdatedAtAtom,
} from '@/atoms/currencyAtoms';
import { formatTradeUnits } from '../libs/exactTokenTradeQuote';

export function useLaunchUsd() {
  const { usd } = useAtomValue(currencyRatesAtom);
  const updated = useAtomValue(currencyRatesUpdatedAtAtom);
  const failed = useAtomValue(currencyRatesLastErrorAtAtom);
  // The global poller can restore an old rate from storage before its first fetch.
  return updated && !failed && Number.isFinite(usd) && usd > 0 ? usd : undefined;
}

export function dollarAmount(value: number, language: string) {
  const precision = value > 0 && value < 0.1
    ? { maximumSignificantDigits: 3 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return value.toLocaleString(language, { style: 'currency', currency: 'USD', ...precision });
}

/** Keep calculations in base units. Round only for display, including sub-cent fees. */
export const LaunchAmount = ({ units, usd }: { units: bigint; usd?: number }) => {
  const { i18n } = useTranslation();
  const exact = formatTradeUnits(units);
  const ae = Number(exact);
  const precision = ae < 1
    ? { maximumSignificantDigits: 5 }
    : { maximumFractionDigits: Math.max(2, 5 - Math.floor(Math.log10(ae))) };
  return (
    <bdi className="launch-value" dir="ltr" title={`${exact} AE`}>
      <strong>{`${ae.toLocaleString(i18n.language, precision)} AE`}</strong>
      {usd && <small>{`≈ ${dollarAmount(ae * usd, i18n.language)}`}</small>}
    </bdi>
  );
};
