import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChartNoAxesCombined } from 'lucide-react';
import { bondingCurveAt, CURVE_UNIT } from '@/utils/bondingCurve';
import { formatVoteAmount } from '@/features/dao/utils/voteRules';

const million = 1_000_000;
const limit = 200;
const atSupply = (supply: number) => bondingCurveAt(BigInt(supply * million) * CURVE_UNIT);
const maxBuy = Number(atSupply(limit).buyCost(CURVE_UNIT));
const x = (supply: number) => (supply / limit) * 336 + 8;
const y = (price: bigint) => 110 - (Number(price) / maxBuy) * 100;
const points = Array.from({ length: 81 }, (_, i) => {
  const supply = (i * limit) / 80;
  return `${x(supply)},${y(atSupply(supply).buyCost(CURVE_UNIT))}`;
}).join(' ');

/** An example supply, never a live quote. Use the same curve as the launch form. */
const BondingCurveGraph = ({ reward }: { reward?: string }) => {
  const { t: trend } = useTranslation('trending');
  const { t, i18n } = useTranslation('common', { keyPrefix: 'launch' });
  const [supply, setSupply] = useState(50);
  const curve = atSupply(supply);
  const buy = curve.buyCost(CURVE_UNIT);
  const sell = supply ? curve.sellProceeds(CURVE_UNIT) : undefined;
  const supplyLabel = (supply * million).toLocaleString(i18n.language);
  return (
    <details className="launch-curve">
      <summary>
        <ChartNoAxesCombined size={20} aria-hidden="true" />
        {t('curve')}
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div>
        <p>{t('curveText')}</p>
        <svg viewBox="0 0 352 122" role="img" aria-label={t('chart')}>
          {[10, 60, 110].map((row) => (
            <path key={row} d={`M8 ${row}h336`} stroke="#544860" strokeDasharray="4 4" />
          ))}
          <polyline points={points} fill="none" stroke="var(--ink-cyan)" strokeWidth="3" />
          <path d={`M${x(supply)} 110V${y(buy)}`} stroke="currentColor" strokeDasharray="3 4" />
          <circle cx={x(supply)} cy={y(buy)} r="6" fill="var(--ink-yellow)" />
        </svg>
        <label>
          <input
            type="range"
            dir="ltr"
            min={0}
            max={limit}
            value={supply}
            aria-label={t('supply')}
            aria-valuetext={supplyLabel}
            onChange={(event) => setSupply(Number(event.target.value))}
          />
          <span className="launch-row">
            {t('supply')}
            <strong>{supplyLabel}</strong>
          </span>
        </label>
        <div aria-live="polite">
          <p className="launch-row">
            {t('next')}
            <bdi>
              {formatVoteAmount(buy, i18n.language)}
              {' '}
              AE
            </bdi>
          </p>
          <p className="launch-row">
            {t('sell')}
            <bdi>{sell ? `${formatVoteAmount(sell, i18n.language)} AE` : '—'}</bdi>
          </p>
        </div>
        <p>{t('curveFee')}</p>
        {reward && (
          <p className="launch-row">
            {trend('tradePanel.reward')}
            <bdi>
              ≈
              {reward}
            </bdi>
          </p>
        )}
        <p>{t('rules')}</p>
        <p>{t('math')}</p>
        <code dir="ltr">
          P(s) ≈ 0.0000001 + 0.001 × (e
          <sup>s / 10⁸</sup>
          {' '}
          − 1) AE
        </code>
      </div>
    </details>
  );
};

export default BondingCurveGraph;
