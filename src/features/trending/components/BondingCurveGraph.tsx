import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChartNoAxesCombined } from 'lucide-react';
import { bondingCurveAt, countForBuyBudget, CURVE_UNIT } from '@/utils/bondingCurve';
import { LaunchAmount } from './LaunchAmount';

const million = 1_000_000;
const limit = 500 * million;
const batch = BigInt(million) * CURVE_UNIT;
const launch = bondingCurveAt(0n);
const costAtLimit = launch.buyCost(BigInt(limit) * CURVE_UNIT);
const atSupply = (supply: number) => bondingCurveAt(BigInt(supply) * CURVE_UNIT);
const height = (price: bigint) => 100 - (Number(price) / 1e18 / 150_000) * 100;
const path = Array.from({ length: 101 }, (_, i) => {
  const price = atSupply((i * limit) / 100).buyCost(batch);
  return `${i},${height(price)}`;
}).join(' ');

function illustrativeSupply(dollars: number, usd: number) {
  const ae = dollars / usd;
  if (!Number.isFinite(ae) || ae > Number(costAtLimit) / 1e18) return undefined;
  const budget = BigInt(Math.floor(ae * 1e18));
  return Number(countForBuyBudget(budget, 0n, CURVE_UNIT, launch.buyCost) / CURVE_UNIT);
}

/** Standalone example. Changing the graph never updates the purchase form. */
const BondingCurveGraph = ({ reward, usd }: { reward?: string; usd?: number }) => {
  const { t: trend } = useTranslation('trending');
  const { t, i18n } = useTranslation('common', { keyPrefix: 'launch' });
  const [supply, setSupply] = useState(100 * million);
  const examples = useMemo(() => (usd ? [1, 10, 100, 1000, 10000].map((dollars) => ({
    dollars, count: illustrativeSupply(dollars, usd),
  })) : []), [usd]);
  const curve = atSupply(supply);
  const buy = curve.buyCost(batch);
  const sell = supply >= million ? curve.sellProceeds(batch) : undefined;
  const spent = launch.buyCost(BigInt(supply) * CURVE_UNIT);
  const supplyLabel = supply.toLocaleString(i18n.language);
  const position = (supply / limit) * 100;
  const top = height(buy);
  return (
    <section className="launch-curve" id="pricing" aria-labelledby="curve-title">
      <h2 id="curve-title">
        <ChartNoAxesCombined size={24} aria-hidden="true" />
        {t('curve')}
      </h2>
      <p>{t('curveText')}</p>
      <div className="curve-experiment">
        <div className="curve-visual">
          <div className="launch-row">
            <label htmlFor="curve-slider">{t('supply')}</label>
            <strong>{supplyLabel}</strong>
          </div>
          <div className="curve-scale" dir="ltr">
            <div className="curve-chart">
              {[150, 100, 50, 0].map((value) => (
                <span key={value} style={{ top: `${100 - (value / 150) * 100}%` }}>
                  {value ? `${value}k` : 0}
                </span>
              ))}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={t('chart')}>
                <defs>
                  <linearGradient id="price-fill" x2="0" y2="1">
                    <stop stopColor="var(--ink-cyan)" stopOpacity=".34" />
                    <stop offset="1" stopColor="var(--ink-cyan)" stopOpacity=".03" />
                  </linearGradient>
                </defs>
                <polygon points={`0,100 ${path} 100,100`} fill="url(#price-fill)" />
                <polyline points={path} fill="none" stroke="var(--ink-cyan)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
                <path d={`M${position} 100V${top}`} stroke="var(--ink-yellow)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              </svg>
              <i style={{ left: `${position}%`, top: `${top}%` }} />
            </div>
            <input
              type="range"
              id="curve-slider"
              min={0}
              max={limit}
              step="any"
              value={supply}
              aria-valuetext={supplyLabel}
              onChange={(event) => setSupply(Math.round(event.target.valueAsNumber))}
            />
            <div className="curve-ticks" aria-hidden="true">
              {[0, 100, 200, 300, 400, 500].map((value) => (
                <span key={value}>{value ? t('millions', { count: value }) : 0}</span>
              ))}
            </div>
          </div>
          <div className="curve-caption">
            <p className="curve-key">{t('chart')}</p>
            <button type="button" className="launch-link" onClick={() => setSupply(0)}>
              {t('atLaunch')}
            </button>
          </div>
        </div>
        <div className="curve-readout">
          <h3>{t('spent')}</h3>
          <div aria-live="polite" className="curve-output">
            <LaunchAmount units={spent} usd={usd} />
          </div>
          {usd && (
            <div className="launch-presets" role="group" aria-label={t('dollarExamples')} dir="ltr">
              {examples.map(({ dollars, count }) => count !== undefined && (
                <button
                  type="button"
                  key={dollars}
                  aria-pressed={supply === count}
                  onClick={() => setSupply(count)}
                >
                  {dollars.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}
                </button>
              ))}
            </div>
          )}
          <div className="launch-row">
            <span>{t('next')}</span>
            <LaunchAmount units={buy} usd={usd} />
          </div>
          <div className="launch-row">
            <span>{t('sell')}</span>
            {sell !== undefined ? <LaunchAmount units={sell} usd={usd} /> : '—'}
          </div>
          <p>{t('scenario')}</p>
          {!usd && <p>{t('missingUsd')}</p>}
        </div>
      </div>
      <details>
        <summary>
          {t('breakdown')}
          <ChevronDown size={18} aria-hidden="true" />
        </summary>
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
      </details>
    </section>
  );
};

export default BondingCurveGraph;
