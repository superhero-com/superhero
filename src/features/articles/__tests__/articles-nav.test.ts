import { describe, expect, it } from 'vitest';
import {
  getMobileFooterNavigationItems,
  getMobileMenuNavigationItems,
  getNavigationItems,
} from '@/components/layout/app-header/navigationItems';

describe('Articles navigation', () => {
  it('opens the second group of the sidebar and links to the Articles page', () => {
    const items = getNavigationItems();
    const chat = items.findIndex((item) => item.id === 'chat');
    expect(items[chat + 1]).toMatchObject({ id: 'articles', path: '/articles', labelKey: 'nav.articles' });
  });

  it('is in the mobile menu, not the tab bar', () => {
    expect(getMobileFooterNavigationItems('ak_test').some((item) => item.id === 'articles')).toBe(false);
    expect(getMobileMenuNavigationItems().secondary[0]).toMatchObject({ id: 'articles' });
  });
});
