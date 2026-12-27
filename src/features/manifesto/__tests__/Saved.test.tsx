import { Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MyCommunities } from '@/features/welcome/MyCommunities';
import { FollowCommunity } from '@/features/welcome/FollowCommunity';
import { Save, Saved } from '../Saved';
import { TrendsCover } from '../TokenComic';

describe('Personal shortcuts', () => {
  it('combines existing follows and bookmarks once and keeps the reading list separate', () => {
    localStorage.clear();
    localStorage.setItem('sh:interests:v1', JSON.stringify(['music', 'TECH']));
    localStorage.setItem('sh:saved:trends:v1', JSON.stringify([
      { id: '#MUSIC' }, { id: 'NEW SOUND' }, { id: 'ct_sale', label: '#ART' },
      { id: '../posts' }, { id: 'X,Y' }, null,
    ]));
    const preview = () => render(
      <Provider>
        <MemoryRouter>
          <MyCommunities />
          <FollowCommunity name="NEW SOUND" />
          <Saved rail />
          <Save id="post_9" label="Stage lights" />
        </MemoryRouter>
      </Provider>,
    );
    const first = preview();
    const trends = within(screen.getByRole('region', { name: 'My communities' }));
    expect(trends.getAllByText('#MUSIC')).toHaveLength(1);
    expect(trends.getByRole('link', { name: '#NEW SOUND' })).toHaveAttribute('href', '/trends/tokens/NEW%20SOUND');
    expect(trends.getByText('#ART')).toBeVisible();
    expect(trends.getByText('#TECH')).toBeVisible();
    expect(trends.queryByText('#X,Y')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save Stage lights' }));
    fireEvent.click(screen.getByRole('button', { name: 'Unfollow #NEW SOUND' }));
    first.unmount();
    preview();
    expect(screen.queryByText('#NEW SOUND')).toBeNull();
    const books = within(screen.getByRole('region', { name: 'Reading list' }));
    expect(books.getByRole('link')).toHaveAttribute('href', '/articles/post_9');
    fireEvent.click(books.getByRole('button'));
    expect(books.queryByRole('link')).toBeNull();
    localStorage.clear();
  });

  it('closes the mobile saved list with Escape or a click outside', () => {
    render(<MemoryRouter><Saved /></MemoryRouter>);
    const summary = screen.getByText('Reading list').closest('summary')!;
    fireEvent.click(summary);
    const panel = summary.closest('details')!;
    expect(panel.open).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(panel.open).toBe(false);
    expect(summary).toHaveFocus();
    fireEvent.click(summary);
    fireEvent.pointerDown(document.body);
    expect(panel.open).toBe(false);
  });

  it('opens an illustrated guide without needing an account and links to a real example', () => {
    render(<MemoryRouter><TrendsCover title="Hashtag tokens" /></MemoryRouter>);
    const opener = screen.getByText('How tokens work');
    fireEvent.click(opener);
    expect(screen.getByText('Fund the gig')).toBeVisible();
    expect(screen.getByText(/Community tokens can lose all their value/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Explore #MUSIC' })).toHaveAttribute('href', '/trends/tokens/MUSIC');
    fireEvent.click(opener);
    expect(screen.getByText('Fund the gig')).not.toBeVisible();
  });
});
