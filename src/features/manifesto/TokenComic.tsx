import { BookOpen, ChevronDown, ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { CoinBasics } from './CoinBasics';

const panels = [
  { key: 'find', art: 'trends' },
  { key: 'price', art: 'price' },
  { key: 'vote', art: 'concert' },
];

export const TokenComic = ({ compact = false }: { compact?: boolean }) => {
  const { t } = useTranslation('common');
  const { pathname } = useLocation();
  const showExample = pathname.toUpperCase() !== '/TRENDS/TOKENS/MUSIC';
  return (
    <details className={`token-comic sh-ink${compact ? ' is-compact' : ''}`}>
      <summary className="ink-action">
        <BookOpen size={17} aria-hidden="true" />
        {t('comic.how')}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="comic-story">
        <CoinBasics />
        <ol>
          {panels.map(({ key, art }, index) => (
            <li key={key}>
              <div className="comic-shot">
                <img alt="" loading="lazy" src={`/manifesto/${art}.webp`} />
                <span aria-hidden="true">{`0${index + 1}`}</span>
              </div>
              <h2 className="ink-title">{t(`comic.${key}`)}</h2>
              <p>{t(`comic.${key}Text`)}</p>
            </li>
          ))}
        </ol>
        <footer>
          <p>{t('comic.risk')}</p>
          <Link to="/welcome?demo=music">
            {t('welcome.tryMusic')}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {showExample && (
          <Link to="/trends/tokens/MUSIC">
            {t('comic.example')}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
          )}
        </footer>
      </div>
    </details>
  );
};

export const TrendsCover = ({ title }: { title: string }) => {
  const { t } = useTranslation('common');
  return (
    <header className="ink-cover sh-ink trends-cover">
      <div className="ink-space" />
      <div className="ink-hero-text">
        <div className="ink-panel"><img alt="" src="/manifesto/hashtag.webp" /></div>
        <h2 className="ink-title">{title}</h2>
        <p>{t('comic.intro')}</p>
      </div>
      <TokenComic />
    </header>
  );
};
