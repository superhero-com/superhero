import {
  act, fireEvent, render, screen,
} from '@testing-library/react';
import { Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import FeedIntro from '../FeedIntro';

const mount = (connected = false) => {
  const compose = vi.fn();
  const view = render(
    <Provider>
      <MemoryRouter><FeedIntro connected={connected} onCompose={compose} /></MemoryRouter>
    </Provider>,
  );
  return { compose, ...view };
};
const button = (name: string) => screen.getByRole('button', { name });
const tick = () => act(() => vi.advanceTimersByTime(9000));

describe('Feed product tour', () => {
  beforeEach(async () => {
    localStorage.clear();
    await changeLanguage('en');
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('advances on a timer and pauses on demand and while the mouse is over it', () => {
    mount();
    expect(screen.getByRole('heading')).toHaveTextContent('Find your people.');
    tick();
    expect(screen.getByRole('heading')).toHaveTextContent('Own your words.');
    fireEvent.click(button('Pause slideshow'));
    tick();
    expect(screen.getByRole('heading')).toHaveTextContent('Own your words.');
    fireEvent.click(button('Play slideshow'));
    const section = screen.getByRole('region');
    fireEvent.pointerEnter(section, { pointerType: 'mouse' });
    tick();
    expect(screen.getByRole('heading')).toHaveTextContent('Own your words.');
    fireEvent.pointerLeave(section, { pointerType: 'mouse' });
    tick();
    expect(screen.getByRole('heading')).toHaveTextContent('Back a creator.');
  });

  it('supports touch, keyboard, wrapping, and direct actions for every slide', () => {
    const { compose } = mount();
    expect(screen.getByRole('link', { name: 'Explore communities' })).toHaveAttribute('href', '/trends/tokens');
    fireEvent.click(button('Previous slide'));
    expect(screen.getByRole('link')).toHaveAttribute('href', '/trends/daos');
    fireEvent.keyDown(button('Next slide'), { key: 'ArrowLeft' });
    expect(screen.getByRole('link')).toHaveAttribute('href', '/articles');
    const section = screen.getByRole('region');
    fireEvent.touchStart(section, { touches: [{ clientX: 10, clientY: 80 }] });
    fireEvent.touchEnd(section, { changedTouches: [{ clientX: 90, clientY: 85 }] });
    expect(screen.getByRole('link')).toHaveAttribute('href', '/shorts');
    fireEvent.click(button('Slide 2 · Own your words.'));
    tick();
    fireEvent.click(button('Write a post'));
    expect(compose).toHaveBeenCalledOnce();
  });

  it('explains treasury funding, publishing, full direct tips, and what a vote funds', () => {
    mount();
    const panel = () => screen.getByRole('paragraph');
    expect(panel()).toHaveTextContent('Each token purchase adds AE to its treasury.');
    fireEvent.click(button('Next slide'));
    expect(panel()).toHaveTextContent('On-chain posts resist censorship');
    fireEvent.click(button('Next slide'));
    expect(panel()).toHaveTextContent('100% of direct tips on Shorts. Network fees are separate.');
    fireEvent.click(button('Slide 5 · Fund the show.'));
    expect(panel()).toHaveTextContent('live shows to community gardens');
  });

  it('starts paused for readers who prefer reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    mount();
    tick();
    expect(button('Play slideshow')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveTextContent('Find your people.');
  });

  it('stays dismissed on return', () => {
    const intro = mount();
    fireEvent.click(button('Hide introduction'));
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    intro.unmount();
    mount();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('respects an unexpired dismissal from the previous carousel', () => {
    localStorage.setItem('hero_banner_dismissed_until', new Date(Date.now() + 60000).toISOString());
    mount();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('lets connected readers opt into the tour from Settings', () => {
    const intro = mount(true);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    intro.unmount();
    localStorage.setItem('superhero.feedIntro.dismissed', '0');
    mount(true);
    expect(screen.getByRole('heading')).toHaveTextContent('Find your people.');
  });
});
