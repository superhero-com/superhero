import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, FlaskConical } from 'lucide-react';
import './Markets.css';

const destinations = {
  manage: '/defi/explore/pools',
  pools: '/defi/pool',
  tokens: '/trends/tokens',
  tx: '/defi/explore/pools',
  wallet: '/defi/pool',
};

interface IntroProps {
  page: keyof typeof destinations;
  titleId?: string;
}

export const MarketIntro = ({ page, titleId }: IntroProps) => {
  const { t } = useTranslation('dex');
  const liquidity = page === 'manage' || page === 'pools' || page === 'wallet';
  return (
    <header className={`exchange-hero market-intro market-intro--${page}`}>
      <div className="exchange-copy">
        <span className="exchange-kicker">
          <FlaskConical size={16} aria-hidden />
          {t('lab.experimental')}
          {' '}
          · æternity
        </span>
        <h1 id={titleId}>{t(`poolsGuide.${page}`)}</h1>
        <p>{t(`poolsGuide.${page}Intro`)}</p>
        <Link to={destinations[page]}>
          {t(`poolsGuide.${page === 'wallet' ? 'pools' : page}Cta`)}
          <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
      <div className={`exchange-art${liquidity ? '' : ' market-art--chart'}`} aria-hidden />
    </header>
  );
};

export const ReadingGuide = ({ pair = false }: {pair?: boolean}) => {
  const { t } = useTranslation('dex');
  return (
    <details className="reading-guide">
      <summary>{t(pair ? 'poolsGuide.pairInfo' : 'poolsGuide.tokenInfo')}</summary>
      <p>{t(pair ? 'poolsGuide.pairText' : 'poolsGuide.tokenText')}</p>
      {pair && <p>{t('lab.whyText')}</p>}
      {pair && <p>{t('poolsGuide.feesText')}</p>}
      <p>{t(pair ? 'poolsGuide.riskText' : 'lab.compare')}</p>
    </details>
  );
};
