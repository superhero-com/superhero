import { describe, expect, it } from 'vitest';
import {
  getActiveNavigationPath,
  getMobileFooterNavigationItems,
  getNavigationItems,
} from '../navigationItems';

describe('getActiveNavigationPath', () => {
  const items = getNavigationItems();

  it.each([
    ['/trends/daos', '/trends/daos'],
    ['/trends/dao/ct_sale', '/trends/daos'],
    ['/trends/dao/ct_sale/vote/1/ct_vote', '/trends/daos'],
    ['/voting', '/voting'],
    ['/voting/p/ct_poll', '/voting'],
    ['/voting/create', '/voting'],
    ['/voting/account', '/voting'],
    ['/trends/tokens/FOO', '/trends/tokens'],
    ['/leaderboard', '/trends/tokens'],
    ['/trends/leaderboard', '/trends/tokens'],
    ['/home', '/home'],
    ['/', '/'],
  ])('marks %s under %s', (pathname, expected) => {
    expect(getActiveNavigationPath(pathname, items)).toBe(expected);
  });

  it('keeps Feed selected on desktop and mobile while reading a post', () => {
    [items, getMobileFooterNavigationItems()].forEach((links) => {
      expect(getActiveNavigationPath('/post/hello', links)).toBe('/');
      expect(getActiveNavigationPath('/post/hello/comment/1', links)).toBe('/');
      expect(getActiveNavigationPath('/poster', links)).toBeUndefined();
    });
  });

  it('places the new Home above Feed', () => {
    expect(items.slice(0, 2).map((item) => item.path)).toEqual(['/home', '/']);
  });

  it('exposes separate DAO and Governance destinations', () => {
    const expected = [
      expect.objectContaining({ id: 'dao', labelKey: 'nav.dao', path: '/trends/daos' }),
      expect.objectContaining({ id: 'governance', labelKey: 'nav.governance', path: '/voting' }),
    ];
    expect(items.filter(({ id }) => ['dao', 'governance'].includes(id))).toEqual(expected);
  });

  it('keeps creation and financial tools accessible as secondary pages', () => {
    const paths = [
      '/search', '/trends/create', '/get-ae', '/trends/daos', '/voting', '/trends/invite', '/welcome', '/faq',
    ];
    expect(items.filter((item) => item.secondary).map((item) => item.path)).toEqual(paths);
  });

  it('only includes the exchange after opt-in', () => {
    expect(items.some(({ id }) => id === 'dex')).toBe(false);
    const enabled = getNavigationItems(true);
    expect(getActiveNavigationPath('/defi/swap', enabled)).toBe('/defi');
    expect(getActiveNavigationPath('/defi/explore/tokens', enabled)).toBe('/defi');
  });

  it('does not treat a shared prefix as a section match', () => {
    expect(getActiveNavigationPath('/votingsomething', items)).toBeUndefined();
  });
});
