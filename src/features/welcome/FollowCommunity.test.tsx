import { fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import {
  beforeEach, describe, expect, it,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { FollowCommunity } from './FollowCommunity';
import { interestsAtom, topicName } from './visit';

describe('following communities locally', () => {
  beforeEach(() => {
    localStorage.clear();
    changeLanguage('en');
  });

  it('shares follows between Discover and community pages and remembers them on a new visit', () => {
    const store = createStore();
    store.set(interestsAtom, ['MUSIC']);
    const view = render(
      <Provider store={store}>
        <FollowCommunity name="open-source" compact />
        <FollowCommunity name="#OPEN-SOURCE" />
      </Provider>,
    );
    const follow = screen.getAllByRole('button', { name: /Follow #OPEN-SOURCE/ });
    fireEvent.click(follow[0]);
    expect(follow[1]).toHaveAttribute('aria-pressed', 'true');
    expect(store.get(interestsAtom)).toEqual(['OPEN-SOURCE', 'MUSIC']);
    view.unmount();

    const next = createStore();
    render(<Provider store={next}><FollowCommunity name="OPEN-SOURCE" /></Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Unfollow #OPEN-SOURCE' }));
    expect(next.get(interestsAtom)).toEqual(['MUSIC']);
    expect(JSON.parse(localStorage.getItem('sh:communities:v1')!)).toEqual(['MUSIC']);
  });

  it('honors an empty list after the last legacy bookmark is removed', () => {
    localStorage.setItem('sh:saved:trends:v1', JSON.stringify([{ id: 'MUSIC' }]));
    const first = render(<Provider><FollowCommunity name="MUSIC" /></Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Unfollow #MUSIC' }));
    first.unmount();
    render(<Provider><FollowCommunity name="MUSIC" /></Provider>);
    expect(screen.getByRole('button', { name: 'Follow #MUSIC' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('normalizes community names without accepting paths or combined filters', () => {
    expect(topicName(' #en-123 ')).toBe('EN-123');
    expect(topicName('#音乐')).toBe('音乐');
    expect(topicName('музыка')).toBe('МУЗЫКА');
    expect(topicName('موسيقى')).toBe('موسيقى');
    expect(topicName('MUSIC,ART')).toBe('');
    expect(topicName('../posts')).toBe('');
    expect(topicName(null)).toBe('');
  });
});
