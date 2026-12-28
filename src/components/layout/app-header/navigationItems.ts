import { SHORTS_ENABLED } from '@/shorts-enabled';
import { TRENDING_ENABLED } from '@/config';
import * as Ink from './InkIcons';

export interface NavigationItem {
  id: string;
  labelKey: string;
  path?: string;
  /** Other route prefixes that belong to this item's section. */
  matchPaths?: string[];
  icon: typeof Ink.Feed;
  isExternal?: boolean;
  secondary?: boolean;
}

const SHORTS_ITEMS: NavigationItem[] = SHORTS_ENABLED
  ? [{
    id: 'shorts', labelKey: 'nav.shorts', path: '/shorts', icon: Ink.Reel,
  }] : [];

// Also available in More on mobile.
const ARTICLES_ITEMS: NavigationItem[] = [{
  id: 'articles', labelKey: 'nav.articles', path: '/articles', icon: Ink.Paper,
}];

const CALENDAR_ITEM: NavigationItem = {
  id: 'calendar',
  labelKey: 'nav.calendar',
  path: '/calendar',
  icon: Ink.Calendar,
};

const MANIFESTO_ITEM: NavigationItem = {
  id: 'manifesto',
  labelKey: 'nav.manifesto',
  path: '/home',
  matchPaths: ['/welcome'],
  icon: Ink.House,
};

const FEED_ITEM: NavigationItem = {
  id: 'home',
  labelKey: 'nav.home',
  path: '/',
  matchPaths: ['/post'],
  icon: Ink.Feed,
};

const EXPLORE_ITEM: NavigationItem = {
  id: 'explore',
  labelKey: 'nav.explore',
  path: '/trends/tokens',
  matchPaths: ['/leaderboard', '/trends/leaderboard'],
  icon: Ink.Tag,
};

const DEFI_ITEM: NavigationItem = {
  id: 'dex',
  labelKey: 'nav.defi',
  path: '/defi',
  icon: Ink.Swap,
};

const DAO_ITEM: NavigationItem = {
  id: 'dao',
  labelKey: 'nav.dao',
  path: '/trends/daos',
  matchPaths: ['/trends/dao'],
  icon: Ink.People,
};

const GOVERNANCE_ITEM: NavigationItem = {
  id: 'governance',
  labelKey: 'nav.governance',
  path: '/voting',
  icon: Ink.Vote,
};

const REFER_EARN_ITEM: NavigationItem = {
  id: 'refer-earn',
  labelKey: 'nav.earnRewards',
  path: '/trends/invite',
  icon: Ink.Prize,
};

const CHAT_ITEM: NavigationItem = {
  id: 'chat',
  labelKey: 'nav.chat',
  path: '/chat',
  icon: Ink.Bubble,
};

const GET_AE_ITEM: NavigationItem = {
  id: 'get-ae',
  labelKey: 'nav.getAe',
  path: '/get-ae',
  icon: Ink.Coin,
};

const CREATE_TOKEN_ITEM: NavigationItem = {
  id: 'create-token',
  labelKey: 'nav.createToken',
  path: '/trends/create',
  icon: Ink.Add,
};

const secondaryItems = (experimental = false, stats = false): NavigationItem[] => [
  {
    id: 'search', path: '/search', labelKey: 'nav.search', icon: Ink.Search, matchPaths: ['/trends/accounts'],
  },
  ...(stats ? [{
    id: 'stats', path: '/stats', labelKey: 'nav.stats', icon: Ink.Chart,
  }] : []),
  ...(TRENDING_ENABLED ? [CREATE_TOKEN_ITEM] : []),
  GET_AE_ITEM,
  ...(TRENDING_ENABLED ? [DAO_ITEM, GOVERNANCE_ITEM, REFER_EARN_ITEM] : []),
  {
    id: 'guide', labelKey: 'welcome.tour', path: '/welcome', icon: Ink.Star,
  },
  {
    id: 'faq', labelKey: 'welcome.help', path: '/faq', icon: Ink.Help,
  },
  ...(experimental ? [DEFI_ITEM] : []),
];

export const getNavigationItems = (experimental = false, stats = false): NavigationItem[] => [
  MANIFESTO_ITEM,
  FEED_ITEM,
  ...(TRENDING_ENABLED ? [EXPLORE_ITEM] : []),
  ...SHORTS_ITEMS,
  ...ARTICLES_ITEMS,
  CALENDAR_ITEM,
  CHAT_ITEM,
  ...secondaryItems(experimental, stats).map((item) => ({ ...item, secondary: true })),
];

export const getAppNavigationItems = (
  activeAccount?: string | null,
  experimental = false,
  stats = false,
): NavigationItem[] => [
  ...getNavigationItems(experimental, stats),
  {
    id: 'account',
    labelKey: 'nav.superheroId',
    path: activeAccount ? `/users/${activeAccount}` : undefined,
    icon: Ink.Head,
  },
];

/**
 * Items rendered directly in the mobile footer bar. DeFi, DAO and Governance are moved
 * into the "More" dropdown to keep the bar compact on small screens.
 *
 * In PWA standalone mode, the Chat item is always shown.
 * In browser mode, Chat may be omitted to prioritize other actions.
 */
export const getMobileFooterNavigationItems = (
  activeAccount?: string | null,
  pwaMode?: boolean,
): NavigationItem[] => [
  FEED_ITEM,
  ...(TRENDING_ENABLED ? [EXPLORE_ITEM] : []),
  ...SHORTS_ITEMS,
  ...(pwaMode ? [CHAT_ITEM] : []),
  {
    id: 'account',
    labelKey: 'nav.superheroId',
    path: activeAccount ? `/users/${activeAccount}` : undefined,
    icon: Ink.Head,
  },
];

/**
 * Items shown inside the mobile "More" dropdown.
 */
export const getMobileMoreNavigationItems = (
  experimental = false,
  stats = false,
): NavigationItem[] => [
  MANIFESTO_ITEM,
  ...ARTICLES_ITEMS,
  CALENDAR_ITEM,
  ...secondaryItems(experimental, stats),
];

const isUnderPath = (pathname: string, path: string) => (path === '/'
  ? pathname === '/'
  : pathname === path || pathname.startsWith(`${path}/`));

export const getActiveNavigationPath = (
  pathname: string,
  navigationItems: NavigationItem[],
): string | undefined => navigationItems
  .filter((item): item is NavigationItem & { path: string } => !!item?.path && !item?.isExternal)
  .flatMap((item) => [item.path, ...(item.matchPaths ?? [])]
    .filter((path) => isUnderPath(pathname, path))
    .map((path) => ({ itemPath: item.path, matchedLength: path.length })))
  .sort((a, b) => b.matchedLength - a.matchedLength)[0]?.itemPath;
