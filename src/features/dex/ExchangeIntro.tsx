import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronDown, FlaskConical } from 'lucide-react';
import { Tag } from '@/components/layout/app-header/InkIcons';

export const ExchangeIntro = ({ wrap = false }: { wrap?: boolean }) => {
  const { t } = useTranslation('dex');
  // Enter at the form when following a guide link from below the fold.
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [wrap]);
  return (
    <header className="exchange-hero">
      <div className="exchange-copy">
        <span className="exchange-kicker">
          <FlaskConical size={16} aria-hidden />
          {t('lab.experimental')}
          {' '}
          · æternity
        </span>
        <h1>{t(wrap ? 'lab.wrapTitle' : 'lab.title')}</h1>
        <p>{t(wrap ? 'lab.wrapIntro' : 'lab.intro')}</p>
        <Link className="exchange-mobile-trends" to="/trends/tokens">
          {t('lab.hashtags')}
          <ArrowRight size={15} aria-hidden />
        </Link>
      </div>
      <div className={`exchange-art${wrap ? ' exchange-art--wrap' : ''}`} aria-hidden="true" />
    </header>
  );
};

const swapSteps = ['what', 'receive', 'cost', 'whyWrap'];
const wrapSteps = ['wrapHow', 'wrapCost', 'whyWrap'];

export const ExchangeGuide = ({ wrap = false }: { wrap?: boolean }) => {
  const { t } = useTranslation('dex');
  return (
    <aside className="exchange-guide" aria-label={t('lab.guide')}>
      <section className="exchange-community">
        <div>
          <h2>
            <Tag aria-hidden />
            {t('lab.hashtags')}
          </h2>
          <p>{t('lab.community')}</p>
          <Link to="/trends/tokens/MUSIC">
            {t('lab.music')}
            <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
        <img src="/manifesto/music.webp" alt="" />
      </section>
      <section className="exchange-lessons">
        <h2>{t('lab.how')}</h2>
        {(wrap ? wrapSteps : swapSteps).map((step, index) => (
          <details key={step} open={index === 0}>
            <summary>
              <span aria-hidden="true">{index + 1}</span>
              {t(`lab.${step}`)}
              <ChevronDown aria-hidden size={17} />
            </summary>
            <p>{t(`lab.${step}Text`)}</p>
            {step === 'wrapHow' && <p>{t('lab.wrapExample')}</p>}
            {step === 'whyWrap' && (
              <Link to={wrap ? '/defi/swap' : '/defi/wrap'}>
                {t(wrap ? 'lab.back' : 'lab.openWrap')}
                <ArrowRight aria-hidden size={15} />
              </Link>
            )}
          </details>
        ))}
        <details>
          <summary>
            <Tag aria-hidden size={18} />
            {t('lab.difference')}
            <ChevronDown size={17} aria-hidden />
          </summary>
          <p>{t('lab.compare')}</p>
          <p>{t('lab.check')}</p>
        </details>
      </section>
    </aside>
  );
};
