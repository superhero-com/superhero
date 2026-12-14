/**
 * Closed list of user journey steps. The API keeps the same list and drops anything else,
 * so a new name has to land in both repos (superhero-api `src/journey`).
 *
 * An event is only ever: this name, the route pattern it happened on, and a timestamp.
 * Never add a field that could tie it to a wallet, an X handle, a name, a token or a post.
 */
export const JOURNEY_EVENTS = [
  'page_view',
  // What happened on a page before the visitor left it. `page_engaged` is sent once per page
  // view (10 s visible, a scroll past half the page, or a tap on a control), so an exit can be
  // told apart from a bounce. `outbound_click` is a link or button that leaves for another site;
  // `new_tab_open` is a page of this app opened in a new tab (which starts its own id).
  'page_engaged',
  'outbound_click',
  'new_tab_open',
  // Profile / onboarding flow, in the order people walk it.
  'profile_view',
  'profile_edit_open',
  'claim_account_open',
  'claim_account_done',
  'x_connect_start',
  'x_connected',
  'post_created',
  'token_created',
  // Wallet
  'wallet_connect_open',
  'wallet_connected',
  'wallet_created',
  // Trade / DeFi
  'token_view',
  // Token page: a tab opened, the buy form opened, the Earn AE card's button, Share.
  'token_tab_feed',
  'token_tab_trade',
  'token_tab_info',
  'token_tab_transactions',
  'token_tab_holders',
  'token_buy_open',
  'earn_ae_card_click',
  'token_share_click',
  'token_buy_done',
  'token_sell_done',
  'swap_done',
  'liquidity_added',
  // Social
  'post_open',
  'post_reply_open',
  'tip_open',
  'tip_sent',
  'reply_created',
  // Chat / governance
  'chat_message_sent',
  'dao_vote_open',
  'governance_vote_done',
] as const;

export type JourneyEvent = typeof JOURNEY_EVENTS[number];

const EVENT_SET: ReadonlySet<string> = new Set(JOURNEY_EVENTS);

export const isJourneyEvent = (name: unknown): name is JourneyEvent => (
  typeof name === 'string' && EVENT_SET.has(name)
);
