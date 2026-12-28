import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, ArrowUpRight, KeyRound, Mic2, PenLine, Zap,
} from 'lucide-react';
import '@/features/discovery/Story.css';

const powers = [
  {
    name: 'identity', art: 'keys', icon: KeyRound, url: '/wallet', label: 'wallet',
  },
  {
    name: 'post', art: 'signal', icon: PenLine, url: '/', label: 'join',
  },
  {
    name: 'tip', art: 'tips', icon: Zap, url: '/shorts', label: 'shorts',
  },
  {
    name: 'fund', art: 'music', icon: Mic2, url: '/trends/tokens/MUSIC', label: 'music',
  },
];

const Landing = () => {
  const { t } = useTranslation('discovery');
  const [active, setActive] = useState(0);
  const power = powers[active];
  return (
    <div className="story-page story-about">
      <header className="about-cover">
        <div>
          <span className="story-label">{t('about')}</span>
          <h1>
            {t('line1')}
            <br />
            <em>{t('line2')}</em>
          </h1>
          <p>{t('aboutLead')}</p>
          <div className="story-actions">
            <Link className="story-go" to="/">
              {t('join')}
              <ArrowRight aria-hidden />
            </Link>
            <Link to="/home">
              {t('read')}
              <ArrowUpRight aria-hidden />
            </Link>
          </div>
        </div>
        <img src="/manifesto/cover.webp" width="502" height="502" alt="" />
      </header>
      <section id="features" className="about-powers">
        <h2>{t('choose')}</h2>
        <div className="power-choice">
          {powers.map(({ name, icon: Icon }, index) => (
            <button key={name} type="button" aria-pressed={active === index} onClick={() => setActive(index)} aria-controls="identity">
              <Icon size={19} aria-hidden />
              {t(name)}
            </button>
          ))}
        </div>
        <div id="identity" className="power-story" aria-live="polite">
          <img src={`/manifesto/${power.art}.webp`} width="502" height="241" alt="" />
          <div>
            <h3>{t(power.name)}</h3>
            <p>{t(`${power.name}Text`)}</p>
            <Link to={power.url}>
              {t(power.label)}
              <ArrowRight size={16} aria-hidden />
            </Link>
          </div>
        </div>
      </section>
      <section id="mobile" className="about-links">
        <div>
          <h2>{t('pocket')}</h2>
          <a href="https://apps.apple.com/us/app/superhero-web3-communities/id6758045846">
            App Store
            <ArrowUpRight />
          </a>
          <a href="https://play.google.com/store/apps/details?id=com.superhero.apps">
            Google Play
            <ArrowUpRight />
          </a>
        </div>
        <div>
          <h2>{t('open')}</h2>
          <Link to="/faq">
            {t('faq')}
            <ArrowRight />
          </Link>
          <Link to="/whitepaper">
            {t('paper')}
            <ArrowRight />
          </Link>
          <a href="https://github.com/superhero-com/superhero-agent-skill">
            {t('agents')}
            <ArrowUpRight />
          </a>
        </div>
      </section>
    </div>
  );
};

export default Landing;
