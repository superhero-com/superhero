import { useState } from 'react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider, createStore } from 'jotai';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import MobileMenuDrawer from '../MobileMenuDrawer';

const {
  state, disconnectWallet, openSettings,
} = vi.hoisted(() => ({
  state: { activeAccount: undefined as string | undefined, experimental: false, stats: false },
  disconnectWallet: vi.fn(() => Promise.resolve()),
  openSettings: vi.fn(),
}));

vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { dir: () => 'ltr' } }),
}));
vi.mock('@/hooks/useChainName', () => ({ useChainName: () => ({ chainName: 'jc.chain' }) }));
vi.mock('../../../../hooks/useAeSdk', () => ({ useAeSdk: () => state }));
vi.mock('../../../../hooks/useWalletConnect', () => ({ useWalletConnect: () => ({ disconnectWallet }) }));
vi.mock('@/hooks/useExperimentalDex', () => ({ useExperimentalDex: () => [state.experimental] }));
vi.mock('@/hooks/useStatsPreference', () => ({ useStatsPreference: () => [state.stats] }));
vi.mock('@/features/profile-images/useViewerAccess', () => ({ useViewerAccess: () => ({ openSettings }) }));
vi.mock('@/components/ConnectWalletButton', () => ({ ConnectWalletButton: () => <button type="button">connect</button> }));
vi.mock('@/components/AddressAvatar', () => ({ default: () => <span /> }));
vi.mock('../../MobileNetworkStats', () => ({ default: () => <div>network stats</div> }));
vi.mock('../../LanguageSwitcher', () => ({ default: () => <button type="button">language</button> }));

const renderMenu = (path = '/') => {
  const onOpenChange = vi.fn();
  render(
    <MemoryRouter initialEntries={[path]}>
      <MobileMenuDrawer open onOpenChange={onOpenChange} />
    </MemoryRouter>,
  );
  onOpenChange.mockClear();
  return { onOpenChange };
};

describe('MobileMenuDrawer', () => {
  beforeEach(() => {
    Object.assign(state, { activeAccount: undefined, experimental: false, stats: false });
    vi.clearAllMocks();
    document.documentElement.dir = 'ltr';
  });

  it('lists every page in the sidebar order and marks the current one', () => {
    renderMenu('/voting');
    const rows = screen.getByRole('navigation', { name: 'labels.menu' }).querySelectorAll('a, button');
    expect([...rows].map((row) => row.textContent)).toEqual([
      'nav.manifesto', 'nav.home', 'nav.explore', 'nav.shorts', 'nav.articles', 'nav.chat',
      'nav.settings', 'nav.search', 'nav.createToken', 'nav.getAe', 'nav.dao', 'nav.governance',
      'nav.earnRewards', 'welcome.tour', 'welcome.help',
    ]);
    expect(screen.getByRole('link', { name: 'nav.governance' })).toHaveAttribute('aria-current', 'page');
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('adds Community stats and Swap once they are turned on', () => {
    Object.assign(state, { experimental: true, stats: true });
    renderMenu();
    expect(screen.getByRole('link', { name: 'nav.stats' })).toHaveAttribute('href', '/stats');
    expect(screen.getByRole('link', { name: 'nav.defi' })).toHaveAttribute('href', '/defi');
  });

  it('shows the network stats on the feed only', () => {
    renderMenu();
    expect(screen.getByText('network stats')).toBeInTheDocument();
    cleanup();
    renderMenu('/voting');
    expect(screen.queryByText('network stats')).toBeNull();
  });

  it('offers to connect when there is no wallet', () => {
    renderMenu();
    expect(screen.getByRole('button', { name: 'connect' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'aria.accountMenu' })).toBeNull();
  });

  it('shows the connected account, with wallet settings and log out behind the dots button', async () => {
    state.activeAccount = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';
    renderMenu();
    expect(screen.getByRole('link', { name: 'aria.viewProfile' }))
      .toHaveAttribute('href', `/users/${state.activeAccount}`);
    expect(screen.getByText('jc.chain')).toBeInTheDocument();
    expect(screen.getByText('ak_2sw…FRQ')).toBeInTheDocument();
    expect(screen.queryByText('buttons.logout')).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'aria.accountMenu' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'viewer.settings' }));
    expect(openSettings).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole('button', { name: 'aria.accountMenu' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'buttons.logout' }));
    expect(disconnectWallet).toHaveBeenCalledOnce();
  });

  it('closes when a page is picked', () => {
    const { onOpenChange } = renderMenu();
    fireEvent.click(screen.getByRole('link', { name: 'nav.articles' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('moves the page aside only while it is open', () => {
    renderMenu();
    expect(document.documentElement).toHaveAttribute('data-mobile-menu', 'open');
    cleanup();
    expect(document.documentElement).not.toHaveAttribute('data-mobile-menu');
  });

  it('closes with Esc', () => {
    const { onOpenChange } = renderMenu();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  describe('opened from its button', () => {
    const store = createStore();
    const Page = () => {
      const [open, setOpen] = useState(false);
      return (
        <Provider store={store}>
          <MemoryRouter>
            <button type="button" onClick={() => setOpen(true)}>open</button>
            <MobileMenuDrawer open={open} onOpenChange={setOpen} />
          </MemoryRouter>
        </Provider>
      );
    };
    const openMenu = () => {
      store.set(contentSettingsOpenAtom, false);
      render(<Page />);
      const button = screen.getByRole('button', { name: 'open' });
      button.focus();
      fireEvent.click(button);
      return button;
    };

    it('gives the focus back to the button', async () => {
      const button = openMenu();
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await waitFor(() => expect(button).toHaveFocus());
      expect(store.get(contentSettingsOpenAtom)).toBe(false);
    });

    it('closes and opens the content settings', async () => {
      openMenu();
      fireEvent.click(screen.getByRole('button', { name: 'nav.settings' }));
      expect(store.get(contentSettingsOpenAtom)).toBe(true);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  it.each([
    ['towards the edge', 'ltr', -90, 5, true],
    ['away from the edge', 'ltr', 90, 5, false],
    ['while scrolling the list', 'ltr', -60, 200, false],
    ['towards the edge, right to left', 'rtl', 90, 5, true],
  ])('swipe %s', (_, dir, dx, dy, closes) => {
    document.documentElement.dir = dir;
    const { onOpenChange } = renderMenu();
    const menu = screen.getByRole('dialog');
    const from = [{ clientX: 200, clientY: 200 }];
    fireEvent.touchStart(menu, { touches: from, changedTouches: from });
    fireEvent.touchEnd(menu, { changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
    expect(onOpenChange).toHaveBeenCalledTimes(closes ? 1 : 0);
  });
});
