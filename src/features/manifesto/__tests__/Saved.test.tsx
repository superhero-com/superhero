import { Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Save, Saved } from '../Saved';
import { TrendsCover } from '../TokenComic';

describe('Personal shortcuts', () => {
  it('saves a hashtag across visits, keeps article links separate and allows removal', () => {
    const preview = () => render(
      <Provider>
        <MemoryRouter>
          <Saved kind="trends" rail />
          <Saved kind="articles" rail />
          <Save kind="trends" id="NEW SOUND" label="#NEW SOUND" />
          <Save kind="articles" id="post_9" label="Stage lights" />
        </MemoryRouter>
      </Provider>,
    );
    const first = preview();
    fireEvent.click(screen.getByRole('button', { name: 'Save #NEW SOUND' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Stage lights' }));
    first.unmount();
    preview();
    const trends = within(screen.getByRole('region', { name: 'Saved communities' }));
    const books = within(screen.getByRole('region', { name: 'Reading list' }));
    expect(trends.getByRole('link')).toHaveAttribute('href', '/trends/tokens/NEW%20SOUND');
    expect(books.getByRole('link')).toHaveAttribute('href', '/articles/post_9');
    fireEvent.click(trends.getByRole('button'));
    fireEvent.click(books.getByRole('button'));
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('closes the mobile saved list with Escape or a click outside', () => {
    render(<MemoryRouter><Saved kind="trends" /></MemoryRouter>);
    const summary = screen.getByText('Saved communities').closest('summary')!;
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
