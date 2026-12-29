import { describe, expect, it } from 'vitest';
import {
  getActiveNavigationPath,
  getMobileFooterNavigationItems,
  getMobileMoreNavigationItems,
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

  it('places the new Home above Feed and in the mobile menu', () => {
    expect(items.slice(0, 2).map((item) => item.path)).toEqual(['/home', '/']);
    expect(getMobileMoreNavigationItems()).toContainEqual(expect.objectContaining({ path: '/home' }));
  });

  it('exposes separate DAO and Governance destinations on desktop and mobile', () => {
    const expected = [
      expect.objectContaining({ id: 'dao', labelKey: 'nav.dao', path: '/trends/daos' }),
      expect.objectContaining({ id: 'governance', labelKey: 'nav.governance', path: '/voting' }),
    ];
    expect(items.filter(({ id }) => ['dao', 'governance'].includes(id))).toEqual(expected);
    const mobileItems = getMobileMoreNavigationItems();
    expect(mobileItems.filter(({ id }) => ['dao', 'governance'].includes(id))).toEqual(expected);
    expect(getActiveNavigationPath('/trends/dao/ct_sale', mobileItems)).toBe('/trends/daos');
  });

  it('keeps creation and financial tools accessible in More on both layouts', () => {
    const paths = [
      '/search', '/trends/create', '/get-ae', '/trends/daos', '/voting', '/trends/invite', '/welcome', '/faq',
    ];
    expect(items.filter((item) => item.secondary).map((item) => item.path)).toEqual(paths);
    expect(getMobileMoreNavigationItems().map((item) => item.path))
      .toEqual(expect.arrayContaining(['/articles', ...paths]));
  });

  it('only includes the exchange in More after opt-in', () => {
    expect(getMobileMoreNavigationItems().some(({ id }) => id === 'dex')).toBe(false);
    const enabled = [getNavigationItems(true), getMobileMoreNavigationItems(true)];
    enabled.forEach((links) => {
      expect(getActiveNavigationPath('/defi/swap', links)).toBe('/defi');
      expect(getActiveNavigationPath('/defi/explore/tokens', links)).toBe('/defi');
    });
  });

  it('does not treat a shared prefix as a section match', () => {
    expect(getActiveNavigationPath('/votingsomething', items)).toBeUndefined();
  });

  it('marks the mobile "More" menu on the governance polls', () => {
    expect(getActiveNavigationPath('/voting', getMobileMoreNavigationItems())).toBe('/voting');
  });
});
