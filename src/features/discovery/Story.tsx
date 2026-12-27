import { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ChartNoAxesCombined, Search, Trophy, Users,
} from 'lucide-react';
import './Story.css';

export type Panel = 'find' | 'rank' | 'hold';

export const Story = ({
  section, title, intro, art = 'find', children,
}: {
  section:string; title:string; intro:string; art?:Panel; children?:ReactNode;
}) => (
  <header className="story-cover">
    <div>
      <span className="story-label">{section}</span>
      <h1>{title}</h1>
      <p>{intro}</p>
      {children}
    </div>
    <div aria-hidden className={`strip-art strip-art--${art}`} />
  </header>
);

const pages = [
  { to: '/search', label: 'find', icon: Search },
  { to: '/leaderboard', label: 'creators', icon: Trophy },
  { to: '/trends/leaderboard', label: 'traders', icon: ChartNoAxesCombined },
  { to: '/trends/accounts', label: 'accounts', icon: Users },
];

export const DiscoveryNav = () => {
  const { t } = useTranslation('discovery');
  return (
    <nav className="story-nav" aria-label={t('find')}>
      {pages.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to}>
          <Icon size={16} aria-hidden />
          {t(label)}
        </NavLink>
      ))}
    </nav>
  );
};
