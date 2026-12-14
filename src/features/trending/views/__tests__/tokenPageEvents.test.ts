import { describe, expect, it } from 'vitest';
import { JOURNEY_EVENTS } from '@/lib/journey';
import { tokenTabEvent } from '../tokenPageEvents';

describe('token page tab events', () => {
  it.each([
    ['posts', 'token_tab_feed'],
    ['trade', 'token_tab_trade'],
    ['details', 'token_tab_info'],
    ['transactions', 'token_tab_transactions'],
    ['holders', 'token_tab_holders'],
  ])('tab %s records %s, a name on the closed list', (tab, name) => {
    expect(tokenTabEvent(tab)).toBe(name);
    expect(JOURNEY_EVENTS).toContain(name);
  });

  it('an unknown tab records nothing', () => {
    expect(tokenTabEvent('chart')).toBeNull();
  });
});
