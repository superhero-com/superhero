import type { JourneyEvent } from '@/lib/journey';

/** Journey event for opening a token page tab. Only the tab kind is recorded. */
const TAB_EVENTS: Record<string, JourneyEvent> = {
  posts: 'token_tab_feed',
  trade: 'token_tab_trade',
  details: 'token_tab_info',
  transactions: 'token_tab_transactions',
  holders: 'token_tab_holders',
};

export function tokenTabEvent(tab: string): JourneyEvent | null {
  return TAB_EVENTS[tab] ?? null;
}
