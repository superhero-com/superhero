import type { ReactNode } from 'react';

interface PageSpaceHeroProps {
  children: ReactNode;
  className?: string;
  art: 'city' | 'hashtag' | 'tips';
}

const PageSpaceHero = ({ children, className = '', art }: PageSpaceHeroProps) => (
  <div className={`sh-ink ink-cover ink-section ink-section--${art} ${className}`}>
    <div className="ink-space" />
    <div className="ink-panel"><img src={`/manifesto/${art}.webp`} alt="" /></div>
    <div className="ink-section__copy">{children}</div>
  </div>
);

export default PageSpaceHero;
