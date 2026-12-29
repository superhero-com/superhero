import { fireEvent, render, screen } from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import SortControls from '../SortControls';

const renderControls = (overrides = {}) => {
  const onSortChange = vi.fn();
  const onToggleEditor = vi.fn();
  render(
    <SortControls
      sortBy="hot"
      editorOpen={false}
      onToggleEditor={onToggleEditor}
      onSortChange={onSortChange}
      {...overrides}
    />,
  );
  return { onSortChange, onToggleEditor };
};

describe('Feed controls', () => {
  beforeEach(async () => { await changeLanguage('en'); });

  it('keeps only the two feeds and the editor in the signed-out toolbar', () => {
    renderControls();
    expect(screen.getAllByRole('button').map((button) => button.textContent))
      .toEqual(['Popular', 'Latest', 'New post']);
    expect(screen.queryByRole('button', { name: 'Following' })).toBeNull();
    expect(screen.queryByTitle('Customize Feed')).toBeNull();
  });

  it.each([
    ['Popular', 'hot'], ['Latest', 'latest'], ['Following', 'following'],
  ])('supports switching to %s directly on both layouts', (name, value) => {
    const { onSortChange } = renderControls({ showFollowing: true, sortBy: value });
    const tab = screen.getByRole('button', { name, pressed: true });
    fireEvent.click(tab);
    expect(onSortChange).toHaveBeenCalledWith(value);
  });

  it('keeps Latest and Following when popular is disabled', () => {
    const { onSortChange } = renderControls({
      popularFeedEnabled: false, sortBy: 'latest', showFollowing: true,
    });
    expect(screen.queryByText('Popular')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Following' }));
    expect(onSortChange).toHaveBeenCalledWith('following');
  });

  it('still lets readers close the composer when only Latest is available', () => {
    const { onToggleEditor } = renderControls({ popularFeedEnabled: false, editorOpen: true });
    expect(screen.getByText('Latest Feed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close editor', expanded: true }));
    expect(onToggleEditor).toHaveBeenCalledOnce();
  });

  it.each(['hot', 'latest', 'following'])('opens the editor from %s', (sortBy) => {
    const { onToggleEditor } = renderControls({ sortBy, showFollowing: true });
    const action = screen.getByRole('button', { name: 'New post', expanded: false });
    expect(action).toHaveAttribute('aria-controls', 'feed-composer');
    fireEvent.click(action);
    expect(onToggleEditor).toHaveBeenCalledOnce();
  });
});
