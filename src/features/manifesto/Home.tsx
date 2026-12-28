import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSetAtom } from 'jotai';
import {
  ArrowDown, ArrowRight, ArrowUpRight, Music2, Sprout, UsersRound,
} from 'lucide-react';
import { Star } from '@/components/layout/app-header/InkIcons';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { HomeGuide, HomeSales } from './HomeSales';
import './ink.css';
import './Home.css';

const panels = [
  { name: 'identity', art: 'keys', action: 'settings' },
  {
    name: 'post', art: 'signal', action: 'publish', to: '/?post=new',
  },
  {
    name: 'tips', art: 'tips', action: 'shorts', to: '/shorts',
  },
];
const projects = [
  { name: 'gig', art: 'concert', icon: Music2 },
  { name: 'garden', art: 'garden', icon: Sprout },
  { name: 'meetup', art: 'city', icon: UsersRound },
];

const Home = () => {
  const { t } = useTranslation('social', { keyPrefix: 'manifesto' });
  const { t: common } = useTranslation('common');
  const settings = useSetAtom(contentSettingsOpenAtom);
  const principles = useRef<HTMLHeadingElement>(null);
  const [project, setProject] = useState(projects[0]);
  const { hash } = useLocation();
  useLayoutEffect(() => {
    if (hash === '#token-sales') {
      document.getElementById('token-sales')?.scrollIntoView?.({ behavior: 'instant' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [hash]);
  const read = (target: HTMLElement | null) => {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  return (
    <main className="sh-ink manifesto">
      <section className="manifesto__cover">
        <div className="ink-space" aria-hidden="true" />
        <div className="ink-panel" aria-hidden="true">
          <img fetchPriority="high" src="/manifesto/cover.webp" width="502" height="502" alt="" />
        </div>
        <div className="manifesto__opening">
          <button type="button" className="manifesto__kicker" onClick={() => read(principles.current)}>
            <Star size={20} aria-hidden="true" />
            {t('kicker')}
            <span>
              {t('read')}
              <ArrowDown size={14} aria-hidden="true" />
            </span>
          </button>
          <h1 className="ink-title">
            <span>{t('keys')}</span>
            <span>{t('words')}</span>
            <span>{t('worth')}</span>
          </h1>
          <p className="manifesto__intro">{t('intro')}</p>
          <div className="manifesto__links">
            <Link to="/" className="ink-action">
              {t('feed')}
              {' '}
              <ArrowRight size={19} aria-hidden="true" />
            </Link>
            <Link to="/welcome" className="manifesto__start">{common('welcome.tour')}</Link>
            <button type="button" onClick={() => read(document.getElementById('token-sales'))}>
              {common('homeSales.saleTitle')}
              <ArrowDown size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <section className="manifesto__chapters" aria-labelledby="principles">
        <h2 id="principles" className="ink-title" tabIndex={-1} ref={principles}>
          <Star size={28} aria-hidden="true" />
          {t('title')}
        </h2>
        <div className="manifesto__strip">
          {panels.map((panel, i) => {
            const action = (
              <>
                {t(panel.action)}
                <ArrowUpRight size={17} aria-hidden="true" />
              </>
            );
            return (
              <article key={panel.name}>
                <div className="manifesto__frame">
                  <img loading="lazy" decoding="async" src={`/manifesto/${panel.art}.webp`} width="502" height="241" alt="" />
                  <span aria-hidden="true" dir="ltr">{`0${i + 1}`}</span>
                </div>
                <h3 className="ink-title">{t(`${panel.name}Title`)}</h3>
                <p>{t(`${panel.name}Body`)}</p>
                {panel.to ? <Link to={panel.to}>{action}</Link> : (
                  <button type="button" aria-haspopup="dialog" onClick={() => settings(true)}>{action}</button>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <HomeSales />

      <section className="manifesto__fund" aria-labelledby="projects-title">
        <div className="ink-space" aria-hidden="true" />
        <div className="manifesto__ideas">
          <p className="manifesto__kicker">
            <Star size={19} aria-hidden="true" />
            {t('label')}
          </p>
          <h2 className="ink-title" id="projects-title">{t('fundTitle')}</h2>
          <p>{t('fundBody')}</p>
          <div className="manifesto__options" role="group" aria-label={t('examples')}>
            {projects.map((option) => (
              <button
                type="button"
                aria-pressed={option === project}
                aria-controls="project-example"
                key={option.name}
                onClick={() => setProject(option)}
              >
                <option.icon size={16} aria-hidden="true" />
                {t(option.name)}
              </button>
            ))}
          </div>
          <Link to="/trends/daos" className="ink-action">
            {t('funds')}
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <figure id="project-example" aria-live="polite">
          <img key={project.art} loading="lazy" decoding="async" src={`/manifesto/${project.art}.webp`} alt="" />
          <figcaption>{t(`${project.name}Body`)}</figcaption>
        </figure>
      </section>
      <HomeGuide />
      <footer>
        <p>{t('signoff')}</p>
        <h2 className="ink-title">{t('source')}</h2>
        <Link className="ink-action" to="/trends/create">
          {common('launch.launch')}
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <div className="manifesto__learn">
          <Link to="/landing">{common('layout.landing')}</Link>
          <Link to="/faq">{common('layout.faq')}</Link>
        </div>
      </footer>
    </main>
  );
};

export default Home;
