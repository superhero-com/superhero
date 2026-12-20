import { describe, expect, it } from 'vitest';
import {
  getMobileFooterNavigationItems,
  getMobileMoreNavigationItems,
  getNavigationItems,
} from '@/components/layout/app-header/navigationItems';

describe('Articles navigation', () => {
  it('sits right after Shorts in the sidebar and links to the Articles page', () => {
    const items = getNavigationItems();
    const shorts = items.findIndex((item) => item.id === 'shorts');
    expect(items[shorts + 1]).toMatchObject({ id: 'articles', path: '/articles', labelKey: 'nav.articles' });
  });

  it('leaves the mobile footer and More menu unchanged', () => {
    expect(getMobileFooterNavigationItems('ak_test').some((item) => item.id === 'articles')).toBe(false);
    expect(getMobileMoreNavigationItems().some((item) => item.id === 'articles')).toBe(false);
  });
});
