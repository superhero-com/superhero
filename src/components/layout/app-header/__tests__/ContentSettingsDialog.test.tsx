import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import { Provider } from 'jotai';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { Viewer } from '@/features/profile-images/useViewerAccess';
import { changeLanguage } from '@/i18n';
import { useContentSettings, weightKeys } from '@/hooks/useContentSettings';
import ContentSettingsDialog from '../ContentSettingsDialog';

const Reader = () => {
  const { language, weights, order } = useContentSettings();
  const { search } = useLocation();
  return (
    <output data-testid="reader">
      {JSON.stringify({
        language, weights, order, search,
      })}
    </output>
  );
};

const mount = (path = '/') => render(
  <Provider>
    <MemoryRouter initialEntries={[path]}>
      <Reader />
      <ContentSettingsDialog />
    </MemoryRouter>
  </Provider>,
);
const read = () => JSON.parse(screen.getByTestId('reader').textContent!);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const expand = () => fireEvent.click(screen.getByText('Customize Popular'));
const weight = (group: string, name: string) => (
  within(screen.getByRole('group', { name: group })).getByRole('button', { name })
);

describe('Shared content settings', () => {
  beforeEach(async () => {
    localStorage.clear();
    await changeLanguage('en');
  });

  it('keeps defaults and advanced choices separate from the current feed until saved', () => {
    mount('/?sortBy=hot&post=new');
    expect(screen.queryByRole('region', { name: 'Wallet settings' })).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Content language' }), {
      target: { value: 'zh' },
    });
    click('Latest');
    expand();
    expect(screen.getAllByRole('button', { name: 'Med', pressed: true })).toHaveLength(8);
    fireEvent.click(weight('Comments', 'High'));
    fireEvent.click(weight('Reads and views', 'Low'));
    expect(read()).toEqual({ weights: {}, search: '?sortBy=hot&post=new' });
    click('Save changes');
    expect(read()).toEqual({
      language: 'zh',
      order: 'latest',
      weights: { comments: 'high', reads: 'low' },
      search: '?post=new',
    });
  });

  it('retains all eight controls, restores the saved values and drops medium overrides', () => {
    const view = mount();
    expand();
    expect(screen.getAllByRole('button', { name: 'High' })).toHaveLength(weightKeys.length);
    fireEvent.click(weight('People who tipped', 'High'));
    fireEvent.click(weight('Number of tips', 'Low'));
    click('Save changes');
    view.unmount();
    mount();
    expand();
    expect(weight('People who tipped', 'High')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(weight('People who tipped', 'Med'));
    click('Save changes');
    expect(read().weights).toEqual({ tipsCount: 'low' });
  });

  it('resets saved ranking and language and lets a returning reader replay the tour', () => {
    localStorage.setItem('superhero.feedIntro.dismissed', '1');
    mount();
    expect(screen.getByRole('switch', { name: 'Show tour on Feed' })).not.toBeChecked();
    click('Popular');
    expand();
    fireEvent.click(weight('Content quality', 'Low'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } });
    click('Save changes');
    expect(read().language).toBe('all');
    click('Reset');
    click('Save changes');
    expect(read()).toEqual({ weights: {}, search: '' });
    expect(localStorage.getItem('superhero.feedIntro.dismissed')).toBe('0');
  });

  it('drops unknown saved fields and never sends invalid ranking values', () => {
    localStorage.setItem('superhero.content-settings.v1', JSON.stringify({
      order: 'mystery', weights: { reads: 'low', likes: 'high', comments: 2 },
    }));
    mount();
    expect(read()).toEqual({ weights: { reads: 'low' }, search: '' });
  });

  it('keeps the connected wallet switch independent of local settings changes', () => {
    localStorage.setItem('account:activeAccount', JSON.stringify('ak_viewer'));
    const toggle = vi.fn();
    const viewer = {
      verified: true, busy: false, error: false, toggle, refresh: vi.fn(),
    };
    render(
      <Provider>
        <MemoryRouter>
          <Viewer.Provider value={viewer}>
            <ContentSettingsDialog />
          </Viewer.Provider>
        </MemoryRouter>
      </Provider>,
    );
    const dialog = within(screen.getByRole('dialog', { name: 'Settings' }));
    const wallet = within(dialog.getByRole('region', { name: 'Wallet settings' }));
    const visibility = wallet.getByRole('switch', { name: 'Show NSFW content' });
    expect(visibility).toHaveAccessibleDescription(/Applies to images and Shorts/);
    expect(viewer.refresh).toHaveBeenCalledOnce();
    expect(toggle).not.toHaveBeenCalled();
    fireEvent.click(visibility);
    expect(toggle).toHaveBeenCalledOnce();
    click('Reset');
    click('Save changes');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('stores the stats preference only after saving and resets it separately', () => {
    const key = 'superhero.show-stats.v1';
    const first = mount('/stats');
    const toggle = screen.getByRole('switch', { name: 'Show community stats' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(localStorage.getItem(key)).toBeNull();
    click('Save changes');
    expect(localStorage.getItem(key)).toBe('true');
    expect(localStorage.getItem('superhero.experimental-dex.v1')).toBeNull();
    first.unmount();
    mount('/stats');
    expect(screen.getByRole('switch', { name: 'Show community stats' })).toBeChecked();
    click('Reset');
    click('Save changes');
    expect(localStorage.getItem(key)).toBe('false');
  });

  it('translates the advanced controls', async () => {
    await changeLanguage('ru');
    try {
      mount();
      fireEvent.click(screen.getByText('Настроить «Горячее»'));
      expect(screen.getAllByRole('button', { name: 'Средний', pressed: true })).toHaveLength(8);
      fireEvent.click(weight('Комментарии', 'Высокий'));
      click('Сохранить');
      expect(read().weights).toEqual({ comments: 'high' });
    } finally {
      await changeLanguage('en');
    }
  });
});
