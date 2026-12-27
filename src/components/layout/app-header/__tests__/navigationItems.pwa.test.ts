import {
  describe, expect, it, vi,
} from 'vitest';
import { getAppNavigationItems, getMobileFooterNavigationItems, getNavigationItems } from '../navigationItems';

/**
 * Chat is on every surface: the tab bar, the mobile menu and the desktop
 * sidebar, in a browser tab as in the installed app.
 *
 * Nothing about key custody depends on this. The chat key is derived from the
 * wallet on unlock and held in memory only; what is stored is encrypted.
 * Without a wallet on the device, `/chat` says so instead of failing.
 */

describe('chat navigation', () => {
  const ids = (items: { id: string }[]) => items.map((i) => i.id);

  it.each([undefined, 'ak_test'])('has the same five tabs everywhere (account: %s)', (account) => {
    expect(ids(getMobileFooterNavigationItems(account)))
      .toEqual(['home', 'explore', 'shorts', 'chat', 'account']);
  });

  it('shows Chat in the desktop sidebar, linking to the in-app chat', () => {
    const chat = getAppNavigationItems('ak_test').find((item) => item.id === 'chat');
    expect(ids(getNavigationItems())).toContain('chat');
    expect(chat?.path).toBe('/chat');
    expect(chat?.isExternal).toBeFalsy();
  });

  it('keeps rankings inside Discover and stats independent of the Swap preference', () => {
    expect(ids(getNavigationItems())).not.toContain('leaderboard');
    expect(ids(getNavigationItems(true))).not.toContain('stats');
    expect(ids(getNavigationItems(false, true))).toContain('stats');
    expect(ids(getNavigationItems(false, true))).not.toContain('dex');
  });
});

describe('isStandalone', () => {
  it('detects the standalone display-mode media query', async () => {
    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' }),
    });
    vi.stubGlobal('navigator', {});
    const { isStandalone } = await import('@/utils/displayMode');
    expect(isStandalone()).toBe(true);
    vi.unstubAllGlobals();
  });

  it('detects iOS standalone, which does not honour the media query', async () => {
    // iOS historically does not reflect `display-mode: standalone`; without the
    // navigator.standalone fallback, an installed iOS app would read as a browser tab.
    vi.resetModules();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { standalone: true });
    const { isStandalone } = await import('@/utils/displayMode');
    expect(isStandalone()).toBe(true);
    vi.unstubAllGlobals();
  });

  it('is false in a plain browser tab', async () => {
    vi.resetModules();
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { standalone: false });
    const { isStandalone } = await import('@/utils/displayMode');
    expect(isStandalone()).toBe(false);
    vi.unstubAllGlobals();
  });
});
