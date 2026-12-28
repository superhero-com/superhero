import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Check, RotateCcw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Star, Tag, Vote, Bubble, Paper,
} from '@/components/layout/app-header/InkIcons';
import { CoinBasics } from '../manifesto/CoinBasics';
import './practice.css';

type Story = 'music' | 'art' | 'tech';
const posters = ['night', 'space', 'day'];
const tips = [1, 3, 5];
const stories = {
  music: {
    frames: ['music', 'ballot', 'gig'],
    icons: [Tag, Vote, Star],
    steps: ['sale', 'proposal'],
    actions: ['buy', 'yes'],
    target: '/trends/tokens/MUSIC',
    link: 'visit',
  },
  art: {
    frames: ['art', 'create', 'create'],
    icons: [Paper, Star, Check],
    steps: ['publish', 'tip'],
    actions: ['sign', 'send'],
    target: '/?post=new',
    link: 'post',
  },
  tech: {
    frames: ['launch', 'tech', 'tech'],
    icons: [Tag, Bubble, Check],
    steps: ['launch', 'gather'],
    actions: ['start', 'invite'],
    target: '/trends/create',
    link: 'build',
  },
};

// A self-contained illustration. None of the three stories uses a wallet,
// sends a message, changes a bookmark or submits a transaction.
const Practice = ({ demo, demos }: { demo: Story; demos: readonly Story[] }) => {
  const { t } = useTranslation('common', { keyPrefix: 'welcome' });
  const [step, setStep] = useState(0);
  const [poster, setPoster] = useState(0);
  const [tip, setTip] = useState(1);
  const [approved, setApproved] = useState(true);
  const [club, setClub] = useState('repair');
  const [when, setWhen] = useState('sat');
  const heading = useRef<HTMLHeadingElement>(null);
  const story = stories[demo];
  const done = step === 2;
  const tag = `#${demo.toUpperCase()}`;
  let balance = '1,999.90 AE';
  if (step) balance = done && approved ? '800.00 AE' : '2,000.00 AE';
  const outcome = demo === 'music' && !approved ? 'revise' : demo;
  const scene = done ? `${outcome}End` : story.steps[step];
  const Icon = story.icons[step];
  const art = done && outcome === 'revise' ? 'music' : story.frames[step];
  const values = { amount: tip, club: t(club), when: t(when) };
  const reset = () => {
    setStep(0);
    setApproved(true);
    setTip(1);
    setPoster(0);
    setClub('repair');
    setWhen('sat');
  };

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [step]);

  const options = (list: string[], active: string, choose: (item: string) => void) => (
    <div className="practice-options" role="group" aria-labelledby="practice-title">
      {list.map((key) => (
        <button key={key} type="button" aria-pressed={key === active} onClick={() => choose(key)}>
          {t(key)}
        </button>
      ))}
    </div>
  );

  return (
    <section className="practice">
      <div className="practice-nav">
        <Link to="/welcome" className="start-back">
          <ArrowLeft size={18} />
          {t('back')}
        </Link>
        <nav aria-label={t('stories')}>
          {demos.map((name) => (
            <Link
              key={name}
              dir="ltr"
              to={`/welcome?demo=${name}`}
              aria-current={name === demo ? 'page' : undefined}
            >
              {`#${name.toUpperCase()}`}
            </Link>
          ))}
        </nav>
      </div>
      <div className="practice-note">
        <Star size={16} aria-hidden="true" />
        {t('practice')}
      </div>
      <div className="start-sheet">
        <div className="start-picture">
          <img key={art} src={`/manifesto/start/${art}.webp`} alt="" />
          <span className="practice-tag ink-title" dir="ltr">{tag}</span>
          <div className="practice-ledger" aria-live="polite">
            {demo === 'music' && (
              <>
                <span>{t('balance')}</span>
                <strong dir="ltr">{balance}</strong>
                {step === 1 && <bdi dir="ltr">+0.10 AE</bdi>}
                {done && approved && <bdi dir="ltr">−1,200 AE</bdi>}
                {done && (
                  <div className="practice-tally">
                    <div aria-hidden="true" data-approved={approved} />
                    {t('result', { yes: approved ? 60 : 40, no: approved ? 40 : 60 })}
                  </div>
                )}
              </>
            )}
            {demo === 'art' && (
              <>
                <img alt="" src={`/manifesto/start/${posters[poster]}.webp`} />
                <span>{t(step ? 'posted' : 'preview')}</span>
                <strong>{done ? t('received', values) : t(posters[poster])}</strong>
              </>
            )}
            {demo === 'tech' && (
              <>
                <span>{t(step ? 'room' : 'club')}</span>
                <strong>{t(club)}</strong>
                {step > 0 && <p>{t(done ? 'sent' : 'draft', values)}</p>}
              </>
            )}
          </div>
        </div>
        <div className="start-copy">
          <div className="start-label">
            <Icon size={20} aria-hidden="true" />
            {t(`${demo}Story`)}
            <span dir="ltr">{`0${step + 1} / 03`}</span>
          </div>
          <h1 className="ink-title" ref={heading} tabIndex={-1} id="practice-title">{t(scene)}</h1>
          <p>{t(`${scene}Text`, values)}</p>
          {demo === 'art' && !step && (
            <div className="practice-options" role="group" aria-labelledby="practice-title">
              {posters.map((key, index) => (
                <button type="button" key={key} aria-pressed={poster === index} onClick={() => setPoster(index)}>
                  {t(key)}
                </button>
              ))}
            </div>
          )}
          {scene === 'tip' && (
            <div className="practice-options" role="group" aria-labelledby="practice-title">
              {tips.map((n) => (
                <button type="button" key={n} aria-pressed={tip === n} onClick={() => setTip(n)} dir="ltr">
                  {`${n} AE`}
                </button>
              ))}
            </div>
          )}
          {scene === 'launch' && options(['repair', 'code'], club, setClub)}
          {scene === 'gather' && options(['sat', 'sun'], when, setWhen)}
          {!done && <small>{t(`${scene}Note`)}</small>}
          {scene === 'proposal' && (
            <details className="practice-rules">
              <summary>{t('rules')}</summary>
              <p>{t('ruleText')}</p>
            </details>
          )}
          <div className="start-links">
            {done ? (
              <>
                <Link className="ink-action" to={story.target}>
                  {t(story.link)}
                  <ArrowRight size={18} />
                </Link>
                <button type="button" onClick={reset}>
                  <RotateCcw size={16} />
                  {t('again')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="ink-action" onClick={() => setStep(step + 1)}>
                  {t(story.actions[step], values)}
                  <ArrowRight size={18} />
                </button>
                {scene === 'proposal' && (
                  <button type="button" onClick={() => { setApproved(false); setStep(2); }}>
                    {t('no')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <CoinBasics />
      <div className="practice-exit">
        <Link to="/">
          {t('skip')}
          <ArrowRight size={16} />
        </Link>
        {demo !== 'tech' && (
          <Link to="/trends/create">
            {t('build')}
            <ArrowRight size={16} />
          </Link>
        )}
      </div>
    </section>
  );
};

export default Practice;
