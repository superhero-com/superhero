import { SHORTS_ENABLED } from '@/shorts-enabled';
import { ARTICLES_ENABLED } from '@/features/articles/config';
import { TRENDING_ENABLED } from '@/config';
import {
  Clapperboard, Home, Search, ArrowLeftRight, Gift, LucideIcon, User, Users, Vote, Landmark,
  MessageCircle, Newspaper,
} from 'lucide-react';

export interface NavigationItem {
  id: string;
  labelKey: string;
  path?: string;
  /** Other route prefixes that belong to this item's section. */
  matchPaths?: string[];
  icon: LucideIcon;
  isExternal?: boolean;
}

const SHORTS_ITEMS: NavigationItem[] = SHORTS_ENABLED
  ? [{
    id: 'shorts', labelKey: 'Shorts', path: '/shorts', icon: Clapperboard,
  }] : [];

// Desktop sidebar only, next to Shorts. Off in builds until the articles API ships.
const ARTICLES_ITEMS: NavigationItem[] = ARTICLES_ENABLED
  ? [{
    id: 'articles', labelKey: 'nav.articles', path: '/articles', icon: Newspaper,
  }] : [];

const HOME_ITEM: NavigationItem = {
  id: 'home',
  labelKey: 'nav.home',
  path: '/',
  icon: Home,
};

const EXPLORE_ITEM: NavigationItem = {
  id: 'explore',
  labelKey: 'nav.explore',
  path: '/trends/tokens',
  icon: Search,
};

const DEFI_ITEM: NavigationItem = {
  id: 'dex',
  labelKey: 'nav.defi',
  path: '/defi',
  icon: ArrowLeftRight,
};

const DAO_ITEM: NavigationItem = {
  id: 'dao',
  labelKey: 'nav.dao',
  path: '/trends/daos',
  matchPaths: ['/trends/dao'],
  icon: Users,
};

const GOVERNANCE_ITEM: NavigationItem = {
  id: 'governance',
  labelKey: 'nav.governance',
  path: '/voting',
  icon: Vote,
};

const REFER_EARN_ITEM: NavigationItem = {
  id: 'refer-earn',
  labelKey: 'nav.earnRewards',
  path: '/trends/invite',
  icon: Gift,
};

const CHAT_ITEM: NavigationItem = {
  id: 'chat',
  labelKey: 'nav.chat',
  path: '/chat',
  icon: MessageCircle,
};

const GET_AE_ITEM: NavigationItem = {
  id: 'get-ae',
  labelKey: 'nav.getAe',
  path: '/get-ae',
  icon: Landmark,
};

export const getNavigationItems = (): NavigationItem[] => [
  HOME_ITEM,
  ...SHORTS_ITEMS,
  ...ARTICLES_ITEMS,
  TRENDING_ENABLED && EXPLORE_ITEM,
  DEFI_ITEM,
  TRENDING_ENABLED && DAO_ITEM,
  TRENDING_ENABLED && GOVERNANCE_ITEM,
  CHAT_ITEM,
  TRENDING_ENABLED && REFER_EARN_ITEM,
].filter(Boolean) as NavigationItem[];

export const getAppNavigationItems = (activeAccount?: string | null): NavigationItem[] => [
  ...getNavigationItems(),
  {
    id: 'account',
    labelKey: 'nav.superheroId',
    path: activeAccount ? `/users/${activeAccount}` : undefined,
    icon: User,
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
  HOME_ITEM,
  ...(TRENDING_ENABLED ? [EXPLORE_ITEM] : []),
  ...SHORTS_ITEMS,
  ...(pwaMode ? [CHAT_ITEM] : []),
  {
    id: 'account',
    labelKey: 'nav.superheroId',
    path: activeAccount ? `/users/${activeAccount}` : undefined,
    icon: User,
  },
];

/**
 * Items shown inside the mobile "More" dropdown.
 */
export const getMobileMoreNavigationItems = (): NavigationItem[] => [
  DEFI_ITEM,
  ...(TRENDING_ENABLED ? [DAO_ITEM, GOVERNANCE_ITEM] : []),
  GET_AE_ITEM,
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
