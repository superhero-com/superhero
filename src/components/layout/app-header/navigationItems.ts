import { SHORTS_ENABLED } from '@/shorts-enabled';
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
    id: 'shorts', labelKey: 'nav.shorts', path: '/shorts', icon: Clapperboard,
  }] : [];

const ARTICLES_ITEM: NavigationItem = {
  id: 'articles', labelKey: 'nav.articles', path: '/articles', icon: Newspaper,
};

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

export const REFER_EARN_ITEM: NavigationItem = {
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

const accountItem = (activeAccount?: string | null): NavigationItem => ({
  id: 'account',
  labelKey: 'labels.profile',
  path: activeAccount ? `/users/${activeAccount}` : undefined,
  icon: User,
});

const compact = (items: (NavigationItem | false)[]) => items.filter(Boolean) as NavigationItem[];

/**
 * The tab pages, in tab bar order. Every menu (desktop sidebar and the mobile
 * menu) starts with them, so the menu and the tab bar read the same way.
 *
 * `withChat` is false only on mobile in a browser tab: Chat keeps its key in
 * client storage, which a tab cannot hold durably (see the PWA tests).
 */
export const getPrimaryNavigationItems = (withChat = true): NavigationItem[] => compact([
  HOME_ITEM,
  TRENDING_ENABLED && EXPLORE_ITEM,
  ...SHORTS_ITEMS,
  withChat && CHAT_ITEM,
]);

/** Every other page, after a divider, in the same order on every surface. */
export const getSecondaryNavigationItems = (): NavigationItem[] => compact([
  ARTICLES_ITEM,
  DEFI_ITEM,
  TRENDING_ENABLED && DAO_ITEM,
  TRENDING_ENABLED && GOVERNANCE_ITEM,
  GET_AE_ITEM,
  TRENDING_ENABLED && REFER_EARN_ITEM,
]);

/** Desktop sidebar: the tab pages, then the rest. */
export const getNavigationItems = (): NavigationItem[] => [
  ...getPrimaryNavigationItems(true),
  ...getSecondaryNavigationItems(),
];

/**
 * Items rendered directly in the mobile tab bar: the tab pages, then Profile.
 * Every other page is in the mobile menu (`getMobileMenuNavigationItems`).
 *
 * In PWA standalone mode, the Chat item is always shown.
 * In browser mode, Chat is left out (no durable key storage in a tab).
 */
export const getMobileFooterNavigationItems = (
  activeAccount?: string | null,
  pwaMode?: boolean,
): NavigationItem[] => [
  ...getPrimaryNavigationItems(Boolean(pwaMode)),
  accountItem(activeAccount),
];

/** The mobile menu: the tab pages first, then every other page. */
export const getMobileMenuNavigationItems = (pwaMode?: boolean) => ({
  primary: getPrimaryNavigationItems(Boolean(pwaMode)),
  secondary: getSecondaryNavigationItems(),
});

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
