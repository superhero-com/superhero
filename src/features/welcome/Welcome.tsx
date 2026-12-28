import {
  lazy, Suspense, useLayoutEffect, useState,
} from 'react';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Check, Plus, Play,
  Gamepad2, Cpu, Music2, Palette, Telescope, Hash,
} from 'lucide-react';
import { useAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  Link, useLocation, useNavigate, useSearchParams,
} from 'react-router-dom';
import { Star } from '@/components/layout/app-header/InkIcons';
import { CreateMenu } from '@/components/layout/app-header/CreateMenu';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';
import { Head } from '@/seo/Head';
import { interestsAtom, topics, WELCOME_SEEN } from './visit';
import '../manifesto/ink.css';
import './welcome.css';

const Practice = lazy(() => import('./Practice'));
const demos = ['music', 'art', 'tech'] as const;
const topicIcons = [Music2, Palette, Cpu, Gamepad2, Telescope];
const choices = [
  { key: 'discover', path: '/welcome?topics=1' },
  { key: 'create', path: '' },
  { key: 'build', path: '/trends/create' },
  { key: 'support', path: '/trends/daos' },
];

const Interests = () => {
  const { t } = useTranslation('common', { keyPrefix: 'welcome' });
  const [interests, save] = useAtom(interestsAtom);
  const [options] = useState(() => [...new Set([...interests, ...topics])]);
  const { state } = useLocation();
  const navigate = useNavigate();
  const { t: common } = useTranslation('common');
  return (
    <section className="start-topics">
      {state?.managing ? (
        <button type="button" className="start-back" onClick={() => navigate(-1)}>
          <ArrowLeft size={18} />
          {common('labels.back')}
        </button>
      ) : (
        <Link to="/welcome" className="start-back">
          <ArrowLeft size={18} />
          {t('back')}
        </Link>
      )}
      <div className="start-sheet">
        <div className="start-picture"><img src="/manifesto/start/discover.webp" alt="" /></div>
        <div className="start-copy">
          <h1 className="ink-title">{common('personal.communities')}</h1>
          <p>{t('personal')}</p>
          <div className="start-tags" role="group" aria-label={common('personal.communities')}>
            {options.map((tag) => {
              const on = interests.includes(tag);
              const Icon = topicIcons[topics.indexOf(tag)] ?? Hash;
              const Toggle = on ? Check : Plus;
              return (
                <button
                  type="button"
                  key={tag}
                  aria-pressed={on}
                  onClick={() => {
                    save((current) => (current.includes(tag)
                      ? current.filter((item) => item !== tag) : [tag, ...current]));
                  }}
                >
                  <Icon size={17} aria-hidden="true" />
                  <bdi dir="ltr">{`#${tag}`}</bdi>
                  <Toggle size={16} aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <div className="start-links">
            <Link className="ink-action" to={interests.length ? '/?sortBy=interests' : '/'}>
              {t(interests.length ? 'showFeed' : 'allPosts')}
              <ArrowRight size={18} />
            </Link>
            <Link to="/trends/tokens?view=communities">{t('allCommunities')}</Link>
          </div>
        </div>
      </div>
    </section>
  );
};

const Start = () => {
  const { t } = useTranslation('common', { keyPrefix: 'welcome' });
  return (
    <>
      <header className="start-cover">
        <div className="start-art">
          <img src="/manifesto/start/hero.webp" fetchPriority="high" alt="" />
        </div>
        <div className="start-intro">
          <div className="start-label">
            <Star size={18} aria-hidden="true" />
            {t('welcome')}
          </div>
          <h1 className="ink-title">
            <span>{t('voice')}</span>
            {' '}
            <span>{t('people')}</span>
          </h1>
          <p>{t('intro')}</p>
          <div className="start-links">
            <Link className="ink-action" to="/welcome?demo=music">
              <Play size={15} fill="currentColor" aria-hidden="true" />
              {t('try')}
            </Link>
            <Link to="/">
              {t('skip')}
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <section className="start-choices" aria-labelledby="path-title">
        <h2 className="ink-title" id="path-title">{t('ask')}</h2>
        <div className="start-panels">
          {choices.map(({ key, path }) => {
            const panel = (
              <>
                <img src={`/manifesto/start/${key}.webp`} alt="" />
                <span className="start-name">
                  <strong className="ink-title">{t(key === 'build' ? 'buildTitle' : key)}</strong>
                  <ArrowUpRight size={23} strokeWidth={2.7} aria-hidden="true" />
                </span>
                <span className="start-hint">{t(`${key}Hint`)}</span>
              </>
            );
            return path ? <Link key={key} to={path}>{panel}</Link> : (
              <CreateMenu key={key}><button type="button">{panel}</button></CreateMenu>
            );
          })}
        </div>
      </section>
      <section className="start-stories" aria-labelledby="story-title">
        <h2 className="ink-title" id="story-title">{t('stories')}</h2>
        <div className="start-trio">
          {demos.map((demo) => (
            <Link to={`/welcome?demo=${demo}`} key={demo}>
              <Play size={15} fill="currentColor" aria-hidden="true" />
              <bdi dir="ltr">{`#${demo.toUpperCase()}`}</bdi>
              <span>{t(`${demo}Story`)}</span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
};

const Welcome = () => {
  const [params] = useSearchParams();
  const demo = demos.find((value) => value === params.get('demo'));
  const picking = params.has('topics');
  const { t } = useTranslation('common', { keyPrefix: 'welcome' });
  useLayoutEffect(() => {
    safeLocalStringStorage.setItem(WELCOME_SEEN, '1');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [demo, picking]);
  const renderPage = () => {
    if (demo) {
      return (
        <Suspense fallback={<div className="loading-fallback" />}>
          <Practice key={demo} demo={demo} demos={demos} />
        </Suspense>
      );
    }
    if (picking) return <Interests />;
    return <Start />;
  };
  return (
    <main className="sh-ink start">
      <Head title={t('welcome')} description={t('intro')} canonicalPath="/welcome" ogImage="/manifesto/start/hero.webp" />
      <div className="ink-space" aria-hidden="true" />
      {renderPage()}
    </main>
  );
};

export default Welcome;
