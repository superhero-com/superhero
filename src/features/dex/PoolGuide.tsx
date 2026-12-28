import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ChevronDown, TriangleAlert } from 'lucide-react';

const steps = ['adding', 'fees', 'leaving', 'risk'];

export const PoolNotice = ({ withdraw = false, first = false }: {
  withdraw?: boolean; first?: boolean;
}) => {
  const { t } = useTranslation('dex');
  const message = first ? 'first' : 'warning';
  return (
    <div className="pool-notice">
      <TriangleAlert aria-hidden size={17} />
      <div>
        <strong>{t(withdraw ? 'poolsGuide.redeem' : `poolsGuide.${message}`)}</strong>
        <p>{t('poolsGuide.cost')}</p>
      </div>
    </div>
  );
};

// An isolated, fee-free constant-product example. The ratio drops from 0.5 to 0.125 AE.
// The position is 1% of either 1,000 × 2,000 or 500 × 4,000. No wallet or quotes.
const Practice = () => {
  const { t } = useTranslation('dex');
  const [moved, setMoved] = useState(false);
  const [percent, setPercent] = useState(50);
  const id = useId();
  const ae = moved ? 5 : 10;
  const xyz = moved ? 40 : 20;
  const share = (amount: number) => (amount * percent) / 100;
  return (
    <section className="pool-practice" id="pool-practice">
      <div className="practice-title">
        <h2>{t('poolsGuide.practice')}</h2>
        <span>{t('poolsGuide.sample')}</span>
      </div>
      <p>{t('poolsGuide.demoIntro')}</p>
      <div className="practice-switch">
        <button type="button" aria-pressed={!moved} onClick={() => setMoved(false)}>
          {t('poolsGuide.before')}
        </button>
        <button type="button" aria-pressed={moved} onClick={() => setMoved(true)}>
          {t('poolsGuide.after')}
        </button>
      </div>
      <div className="practice-scene" data-moved={moved} aria-live="polite">
        <span>{t('poolsGuide.share')}</span>
        <div className="practice-assets">
          <div>
            <bdi>
              {ae}
              {' '}
              AE
            </bdi>
            <span><i style={{ width: `${ae * 10}%` }} /></span>
          </div>
          <div>
            <bdi>
              {xyz}
              {' '}
              XYZ
            </bdi>
            <span><i style={{ width: `${xyz * 2.5}%` }} /></span>
          </div>
        </div>
        {moved && <p>{t('poolsGuide.change')}</p>}
        <p>{t(moved ? 'poolsGuide.loss' : 'poolsGuide.original')}</p>
      </div>
      <label htmlFor={id}>{t('poolsGuide.withdraw', { percent })}</label>
      <input
        type="range"
        min="0"
        step="1"
        max="100"
        id={id}
        value={percent}
        aria-valuetext={`${percent}%`}
        onChange={(event) => setPercent(Number(event.target.value))}
      />
      <div className="practice-result">
        <ArrowDown aria-hidden size={17} />
        <span>{t('poolsGuide.return')}</span>
        <output htmlFor={id}>
          <bdi>
            {share(ae)}
            {' '}
            AE +
            {' '}
            {share(xyz)}
            {' '}
            XYZ
          </bdi>
        </output>
      </div>
      <small>{t('poolsGuide.ignore')}</small>
    </section>
  );
};

export const PoolGuide = () => {
  const { t } = useTranslation('dex');
  return (
    <aside className="exchange-guide" aria-label={t('poolsGuide.how')}>
      <Practice />
      <section className="exchange-lessons">
        <h2>{t('poolsGuide.how')}</h2>
        {steps.map((step, index) => (
          <details key={step} open={step === 'fees'}>
            <summary>
              <span aria-hidden>{index + 1}</span>
              {t(`poolsGuide.${step}`)}
              <ChevronDown aria-hidden size={17} />
            </summary>
            <p>{t(`poolsGuide.${step}Text`)}</p>
          </details>
        ))}
      </section>
    </aside>
  );
};
