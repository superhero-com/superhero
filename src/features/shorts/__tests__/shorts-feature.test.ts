import {
  afterEach, describe, it, expect, vi,
} from 'vitest';

describe('Shorts default availability', () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([undefined, '', 'false', '1', 'TRUE', 'true'])('includes navigation regardless of the retired enable flag (%s)', async (value) => {
    vi.resetModules();
    vi.stubEnv('ENABLE_SHORTS', value);
    const { SHORTS_ENABLED } = await import('@/shorts-enabled');
    const {
      getNavigationItems, getMobileFooterNavigationItems, getMobileMoreNavigationItems,
    } = await import('@/components/layout/app-header/navigationItems');
    expect(SHORTS_ENABLED).toBe(true);
    expect(getNavigationItems().some((item) => item.id === 'shorts')).toBe(true);
    const shorts = { id: 'shorts', path: '/shorts' };
    expect(getMobileFooterNavigationItems()[2]).toMatchObject(shorts);
    expect(getMobileFooterNavigationItems('ak_test', true)[2]).toMatchObject(shorts);
    expect(getMobileMoreNavigationItems().some((item) => item.id === 'shorts')).toBe(false);
  });
});
