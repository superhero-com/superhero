import React, {
  useMemo, useState, useCallback, useEffect, useRef, useLayoutEffect,
} from 'react';
import { interestsAtom } from '@/features/welcome/visit';
import {
  Link, useLocation, useNavigate, useNavigationType,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { useOnceRequested } from '@/hooks/useOnceRequested';
import { useContentSettings } from '@/hooks/useContentSettings';
import { activeAccountAtom } from '../../../atoms/accountAtoms';
import type { PostDto } from '../../../api/generated';
import { SuperheroApi } from '../../../api/backend';
import { usePostLanguageFilter } from '../../../hooks/usePostLanguageFilter';
import PostLanguageEmptyState from '../components/PostLanguageEmptyState';
import PostLanguageErrorState from '../components/PostLanguageErrorState';
import WebSocketClient from '../../../libs/WebSocketClient';
import AeButton from '../../../components/AeButton';
import Spinner from '../../../components/Spinner';
import FeedIntro from '../components/FeedIntro';
import '../components/FeedEdition.css';
import Shell from '../../../components/layout/Shell';
import RightRail from '../../../components/layout/DeferredRightRail';
import { useIsMobile } from '../../../hooks/useIsMobile';
import SortControls from '../components/SortControls';
import EmptyState from '../components/EmptyState';
import NewPostsPill from '../components/NewPostsPill';
import { useNewPostsWatcher } from '../hooks/useNewPostsWatcher';
import PostSkeleton from '../components/PostSkeleton';
import ReplyToFeedItem from '../components/ReplyToFeedItem';
import TokenCreatedActivityItem from '../components/TokenCreatedActivityItem';
import TradeActivityItem, { TradeActivityItemData } from '../components/TradeActivityItem';
import TrendingAssetsFeedItem from '../components/TrendingAssetsFeedItem';
import RewardsOnboarding from '../../../components/onboarding/RewardsOnboarding';
import { PostApiResponse } from '../types';
import { Head } from '../../../seo/Head';
import { CONFIG } from '../../../config';
import { useLatestTransactions } from '../../../hooks/useLatestTransactions';
import type { TokenDto } from '../../../api/generated/models/TokenDto';
import { useFollowingFeed } from '../hooks/useFollowingFeed';

const CreatePost = React.lazy(() => import('../components/CreatePost'));

// Custom hook
function useUrlQuery() {
  return new URLSearchParams(useLocation().search);
}

function createSeededRandom(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) % 0x100000000;
    return value / 0x100000000;
  };
}

// Fisher-Yates shuffle seeded so the order is stable within a session but
// changes on every fresh page load (a new seed is generated per mount).
function seededShuffle<T>(items: T[], seed: number): T[] {
  const rng = createSeededRandom(seed);
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const FeedList = ({
  standalone = true,
}: { standalone?: boolean } = {}) => {
  const { t } = useTranslation('social');
  const navigate = useNavigate();
  const location = useLocation();
  const urlQuery = useUrlQuery();
  const queryClient = useQueryClient();
  const ACTIVITY_PAGE_SIZE = 50;
  // Use ref to track current sortBy to avoid stale closure in callbacks
  // Initialize with default value since sortBy isn't defined yet
  const sortByRef = useRef<string>('hot');
  const { latestTransactions } = useLatestTransactions();

  // Only render homepage SEO meta when actually on the homepage
  const isHomepage = location.pathname === '/';
  // A fresh link into Feed should show the tour or composer, even from the
  // bottom of Home. Leave history navigation and in-feed tab changes alone.
  const navigation = useNavigationType();
  const [freshVisit] = useState(isHomepage && navigation === 'PUSH');
  useLayoutEffect(() => {
    if (freshVisit) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [freshVisit]);

  // Comment counts are now provided directly by the API in post.total_comments

  // Check if popular feed is enabled
  const popularFeedEnabled = CONFIG.POPULAR_FEED_ENABLED ?? true;

  // URL parameters
  const { order, weights: popularWeights } = useContentSettings();
  const interests = useAtomValue(interestsAtom);
  // Explicit feed links always win. A new visit starts with the reader's topics.
  const defaultOrder = interests.length ? 'interests' : order;
  const requested = urlQuery.get('sortBy');
  const urlSortBy = requested === 'interests' && !interests.length ? order : requested || defaultOrder;
  const activeAccount = useAtomValue(activeAccountAtom);
  // "following" needs a connected wallet; without one it falls back to the default feed.
  const followingAvailable = !!activeAccount;
  let sortBy: string;
  if (urlSortBy === 'interests' && interests.length) sortBy = 'interests';
  else if (urlSortBy === 'following' && followingAvailable) sortBy = 'following';
  // Force "latest" if popular feed is disabled, otherwise use URL param or default to "hot"
  else if (!popularFeedEnabled) sortBy = 'latest';
  else if (!urlSortBy || ['popular', 'hot', 'following'].includes(urlSortBy)) sortBy = 'hot';
  // Any other value, like the old app's ?sortBy=highest, has always shown the newest-first feed.
  else sortBy = 'latest';
  const byInterest = sortBy === 'interests';
  const isFilteredFeed = byInterest || sortBy === 'following';
  const filterBy = urlQuery.get('filterBy') || 'all';
  const openFromLink = urlQuery.get('post') === 'new';
  const [editorOpen, setEditorOpen] = useState(openFromLink);
  const mountComposer = useOnceRequested(editorOpen);
  const showInlineTrends = useIsMobile(1024) || !isHomepage;

  useEffect(() => {
    if (openFromLink) setEditorOpen(true);
  }, [openFromLink, location.key]);

  const toggleEditor = () => {
    if (editorOpen && openFromLink) {
      urlQuery.delete('post');
      navigate({ search: urlQuery.toString() }, { replace: true });
    }
    setEditorOpen(!editorOpen);
  };

  // Content-language filter shared with Explore. `languageParam` is undefined
  // for "all". Otherwise requests and caches follow the selected UI language.
  const {
    setFilter: setLanguageFilter,
    languageParam,
  } = usePostLanguageFilter();

  // Keep sortByRef in sync with sortBy to avoid stale closures in callbacks
  useEffect(() => {
    sortByRef.current = sortBy;
  }, [sortBy]);

  const trendingInsertSeed = useRef<number>(Math.floor(Math.random() * 0x100000000));
  // Re-generated on every mount (i.e. every page refresh) so the popular
  // feed's ranking order is shuffled on each visit instead of being static.
  const popularShuffleSeed = useRef<number>(Math.floor(Math.random() * 0x100000000));

  // Helper to map a token object or websocket payload into a Post-like item
  const mapTokenCreatedToPost = useCallback((payload: any): PostDto => {
    const saleAddress: string = payload?.sale_address || payload?.address || '';
    const name: string = payload?.token_name || payload?.name || 'Unknown';
    const createdAt: string = payload?.created_at || new Date().toISOString();
    const creatorAddress: string = payload?.creator_address || payload?.creatorAddress || payload?.creator || '';
    const encodedName = encodeURIComponent(name);
    const id = `token-created:${encodedName}:${saleAddress}:${createdAt}_v3`;
    const content = '';
    return {
      id,
      tx_hash: payload?.tx_hash || '',
      tx_args: [
        { token_name: name },
        { sale_address: saleAddress },
        { kind: 'token-created' },
      ],
      sender_address: creatorAddress || saleAddress || '',
      sender: {
        address: creatorAddress || saleAddress || '',
        public_name: '',
        bio: '',
        avatarurl: '',
      },
      contract_address: saleAddress || '',
      type: 'TOKEN_CREATED',
      content,
      topics: [
        'token:created',
        `token_name:${name}`,
        `#${name}`,
        saleAddress ? `token_sale:${saleAddress}` : '',
      ].filter(Boolean) as string[],
      media: [],
      total_comments: 0,
      created_at: createdAt,
    } as PostDto;
  }, []);

  type TradeFeedItem = TradeActivityItemData & {
    kind: 'trade';
    account: string;
    token: TokenDto | null;
  };

  type FeedItem = PostDto | TradeFeedItem;

  const isTradeItem = useCallback((item: FeedItem): item is TradeFeedItem => Boolean((item as TradeFeedItem)?.kind === 'trade'), []);

  // Activities (token-created) fetched in parallel with smaller initial batch + pagination
  const {
    data: activitiesPages,
    isLoading: activitiesLoading,
    fetchNextPage: fetchNextActivities,
    hasNextPage: hasMoreActivities,
    isFetchingNextPage: fetchingMoreActivities,
    refetch: refetchActivities,
  } = useInfiniteQuery<PostDto[], Error>({
    queryKey: ['home-activities'],
    enabled: sortBy === 'latest' && !languageParam,
    initialPageParam: 1,
    queryFn: async ({ pageParam = 1 }) => {
      const resp = await SuperheroApi.listTokens({
        orderBy: 'created_at',
        orderDirection: 'DESC',
        limit: ACTIVITY_PAGE_SIZE,
        page: pageParam as number,
      }).catch(() => ({ items: [] }));
      const items: any[] = resp?.items || [];
      return items
        .map((item) => ({
          sale_address: item?.sale_address || item?.address || '',
          token_name: item?.name || 'Unknown',
          created_at: item?.created_at || new Date().toISOString(),
          creator_address:
            item?.creator_address
            || item?.creatorAddress
            || (item?.creator && (item?.creator.address || item?.creator))
            || item?.owner_address
            || '',
        }))
        .map(mapTokenCreatedToPost);
    },
    getNextPageParam: (lastPage, pages) => (lastPage && lastPage.length === ACTIVITY_PAGE_SIZE
      ? pages.length + 1
      : undefined),
    // Show cached data immediately, refetch in background
    staleTime: 10000, // Consider data fresh for 10 seconds
    refetchOnMount: false, // Don't block on refetch - show cached data immediately
    refetchOnWindowFocus: true, // Refetch when window regains focus
  });
  const activityList: PostDto[] = useMemo(() => {
    const allItems = activitiesPages?.pages
      ? (activitiesPages.pages as PostDto[][]).flatMap((p) => p)
      : [];
    // Deduplicate within activities list (in case backend returns duplicates across pages)
    const seenIds = new Set<string>();
    return allItems.filter((item: PostDto) => {
      const id = String(item?.id || '');
      if (!id || seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });
  }, [activitiesPages]);

  const tradeList = useMemo<TradeFeedItem[]>(() => {
    const seenIds = new Set<string>();
    return (latestTransactions || [])
      .filter((tx) => String(tx?.tx_type || '').toLowerCase() === 'buy')
      .map((tx) => {
        const fallbackId = `${tx?.created_at || ''}:${tx?.account || tx?.address || ''}:${tx?.volume || ''}`;
        const id = `trade:${tx?.tx_hash || tx?.id || fallbackId}`;
        return {
          kind: 'trade' as const,
          id,
          created_at: tx?.created_at || new Date().toISOString(),
          tx_hash: tx?.tx_hash || '',
          tx_type: tx?.tx_type || 'buy',
          account: tx?.account || tx?.address || '',
          volume: tx?.volume || '0',
          priceUsd: tx?.buy_price?.usd ?? tx?.price_data?.usd ?? tx?.price ?? '',
          token: tx?.token || null,
        };
      })
      .filter((item) => {
        if (!item.id || seenIds.has(item.id)) return false;
        seenIds.add(item.id);
        return true;
      });
  }, [latestTransactions]);

  // Live updates for token-created via websocket
  useEffect(() => {
    if (sortBy !== 'latest' || languageParam) return;
    const unsubscribe = WebSocketClient.subscribeToNewTokenSales((payload: any) => {
      const mapped = mapTokenCreatedToPost(payload);
      queryClient.setQueryData(['home-activities'], (prev: any) => {
        // prev is infinite data shape { pages: PostDto[][], pageParams: any[] }
        if (!prev || !prev.pages) {
          return { pages: [[mapped]], pageParams: [1] };
        }
        const first: PostDto[] = prev.pages[0] || [];
        if (first.some((p) => p?.id === mapped.id)) return prev;
        const newFirst = [mapped, ...first].slice(0, ACTIVITY_PAGE_SIZE);
        return { ...prev, pages: [newFirst, ...prev.pages.slice(1)] };
      });
    });
    // eslint-disable-next-line consistent-return
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [mapTokenCreatedToPost, queryClient, sortBy, languageParam]);

  // Infinite query for posts
  // For non-hot: single list of latest posts
  const {
    data: latestData,
    isLoading: latestLoading,
    error: latestError,
    fetchNextPage: fetchNextLatest,
    hasNextPage: hasMoreLatest,
    isFetchingNextPage: fetchingMoreLatest,
    refetch: refetchLatest,
  } = useInfiniteQuery({
    enabled: sortBy === 'latest',
    queryKey: ['posts', {
      limit: 10, sortBy, filterBy, language: languageParam,
    }],
    queryFn: ({ pageParam = 1 }) => SuperheroApi.listPosts({
      limit: 10,
      page: pageParam,
      orderBy: 'created_at',
      orderDirection: 'DESC',
      language: languageParam,
    }) as unknown as Promise<PostApiResponse>,
    getNextPageParam: (lastPage) => {
      if (
        lastPage?.meta?.currentPage
        && lastPage?.meta?.totalPages
        && lastPage.meta.currentPage < lastPage.meta.totalPages
      ) {
        return lastPage.meta.currentPage + 1;
      }
      return undefined;
    },
    initialPageParam: 1,
    // Show cached data immediately, refetch in background
    staleTime: 10000, // Consider data fresh for 10 seconds
    refetchOnMount: false, // Don't block on refetch - show cached data immediately
    refetchOnWindowFocus: true, // Refetch when window regains focus
  });

  // Prefetch activities (token-created) and posts when component mounts or when switching to latest
  const prevSortByForPrefetch = useRef<string | undefined>(undefined);
  useEffect(() => {
    // Only prefetch when switching TO "latest" from another feed or on initial mount
    const shouldPrefetch = sortBy === 'latest' && (
      prevSortByForPrefetch.current === 'hot'
      || prevSortByForPrefetch.current === undefined
    );

    if (shouldPrefetch && !languageParam) {
      // Prefetch activities (token-created) in the background for faster loading
      queryClient.prefetchInfiniteQuery({
        queryKey: ['home-activities'],
        queryFn: async ({ pageParam = 1 }) => {
          const resp = await SuperheroApi.listTokens({
            orderBy: 'created_at',
            orderDirection: 'DESC',
            limit: ACTIVITY_PAGE_SIZE,
            page: pageParam as number,
          }).catch(() => ({ items: [] }));
          const items: any[] = resp?.items || [];
          return items
            .map((item) => ({
              sale_address: item?.sale_address || item?.address || '',
              token_name: item?.name || 'Unknown',
              created_at: item?.created_at || new Date().toISOString(),
              creator_address:
                item?.creator_address
                || item?.creatorAddress
                || (item?.creator && (item?.creator.address || item?.creator))
                || item?.owner_address
                || '',
            }))
            .map(mapTokenCreatedToPost);
        },
        initialPageParam: 1,
        getNextPageParam: (lastPage, pages) => (lastPage && lastPage.length === ACTIVITY_PAGE_SIZE
          ? pages.length + 1
          : undefined),
      });
    }
    if (shouldPrefetch) {
      // Prefetch posts in the background for faster loading (only first page, no search/filter)
      queryClient.prefetchInfiniteQuery({
        queryKey: ['posts', {
          limit: 10, sortBy: 'latest', filterBy: 'all', language: languageParam,
        }],
        queryFn: ({ pageParam = 1 }) => SuperheroApi.listPosts({
          limit: 10,
          page: pageParam,
          orderBy: 'created_at',
          orderDirection: 'DESC',
          language: languageParam,
        }) as unknown as Promise<PostApiResponse>,
        initialPageParam: 1,
        getNextPageParam: (lastPage) => {
          if (
            lastPage?.meta?.currentPage
            && lastPage?.meta?.totalPages
            && lastPage.meta.currentPage < lastPage.meta.totalPages
          ) {
            return lastPage.meta.currentPage + 1;
          }
          return undefined;
        },
      });
    }

    prevSortByForPrefetch.current = sortBy;
  }, [sortBy, queryClient, mapTokenCreatedToPost, ACTIVITY_PAGE_SIZE, languageParam]);

  // Refetch in background when switching to latest (non-blocking)
  // This updates the feed with new items without blocking the UI
  const prevSortByRef = useRef(sortBy);
  useEffect(() => {
    // Only refetch when switching TO "latest" from another feed
    if (sortBy === 'latest' && prevSortByRef.current !== 'latest') {
      // Refetch in background (non-blocking) to get newest posts and activities
      // Cached data is shown immediately, new items will be added when refetch completes
      refetchLatest();
      if (!languageParam) refetchActivities();
    }
    prevSortByRef.current = sortBy;
  }, [sortBy, refetchLatest, refetchActivities, languageParam]);

  // For hot: fetch popular posts first, then latest posts (filtering out popular ones)
  const {
    data: popularData,
    isLoading: popularLoading,
    error: popularError,
    fetchNextPage: fetchNextPopular,
    hasNextPage: hasMorePopular,
    isFetchingNextPage: fetchingMorePopular,
    refetch: refetchPopular,
  } = useInfiniteQuery({
    enabled: sortBy === 'hot',
    queryKey: ['popular-posts', { limit: 10, weights: popularWeights, language: languageParam }],
    queryFn: async ({ pageParam = 1 }) => {
      const response = await SuperheroApi.listPopularPosts({
        page: pageParam as number,
        limit: 10,
        weights: Object.keys(popularWeights).length > 0 ? popularWeights : undefined,
        language: languageParam,
      }) as PostApiResponse;
      const items = (response as any)?.items;
      if (Array.isArray(items) && items.length > 1 && !Object.keys(popularWeights).length) {
        return {
          ...response,
          items: seededShuffle(items, popularShuffleSeed.current + (pageParam as number)),
        } as PostApiResponse;
      }
      return response;
    },
    getNextPageParam: (lastPage: any, allPages: any[]) => {
      // Continue pagination if we have totalPages and haven't reached it yet
      const meta = lastPage?.meta;
      const items = lastPage?.items || [];

      // Stop if we got an empty page AND we've already fetched at least one page
      // (This handles the case where backend
      // returns wrong totalPages but we've exhausted actual posts)
      if (items.length === 0 && allPages.length > 0) {
        return undefined;
      }

      // Stop if totalItems is set and we've fetched all items
      // This handles the case where backend returns wrong totalPages
      if (meta?.totalItems && meta?.itemCount) {
        // Calculate total items fetched across all pages
        const totalFetched = allPages.reduce((sum, page) => sum + (page?.items?.length || 0), 0);

        // If we've fetched all items (or more), stop
        if (totalFetched >= meta.totalItems) {
          return undefined;
        }
      }

      const hasMore = meta?.currentPage && meta?.totalPages && meta.currentPage < meta.totalPages;
      const nextPage = hasMore ? meta.currentPage + 1 : undefined;

      return nextPage;
    },
    initialPageParam: 1,
    // Show cached data immediately, refetch in background
    staleTime: 10000, // Consider data fresh for 10 seconds
    refetchOnMount: false, // Don't block on refetch - show cached data immediately
    refetchOnWindowFocus: true, // Refetch when window regains focus
  });

  // Track popular post IDs to filter them out from latest posts
  const popularPostIds = useMemo(() => {
    if (!popularData?.pages) return new Set<string>();
    const ids = new Set<string>();
    popularData.pages.forEach((page: any) => {
      if (page?.items) {
        page.items.forEach((item: any) => {
          if (item?.id) ids.add(String(item.id));
        });
      }
    });
    return ids;
  }, [popularData]);

  // Check if popular posts are exhausted (no more pages and we have data)
  const popularExhausted = useMemo(() => {
    if (!popularData?.pages || popularData.pages.length === 0) return false;
    const lastPage = popularData.pages[popularData.pages.length - 1];
    const meta = lastPage?.meta;
    const lastPageItems = lastPage?.items || [];

    // Calculate total items fetched across all pages
    const totalFetched = popularData.pages
      .reduce((sum: number, page: any) => sum + (page?.items?.length || 0), 0);

    // Popular posts are exhausted if:
    // 1. The last page returned 0 items (backend indicates no more popular posts), OR
    // 2. The last page returned fewer items
    // than requested (indicates no more popular posts available), OR
    // 3. We've reached the last page according to meta (if totalPages seems reasonable < 100), OR
    // 4. We've fetched all items according
    // to totalItems (only if totalItems seems reasonable < 1000)
    const lastPageEmpty = lastPageItems.length === 0 && popularData.pages.length > 0;
    // If we requested 10 items but got fewer, we've exhausted popular posts
    const lastPageIncomplete = (
      lastPageItems.length > 0
      && lastPageItems.length < 10
      && popularData.pages.length > 0
    );
    // Only trust totalPages if it seems reasonable (popular posts shouldn't be thousands)
    const reasonableTotalPages = meta?.totalPages && meta.totalPages < 100;
    const reachedLastPage = (
      reasonableTotalPages
      && meta?.currentPage
      && meta.currentPage >= meta.totalPages
    );
    // Only trust totalItems if it seems reasonable (popular posts shouldn't be thousands)
    const reasonableTotalItems = meta?.totalItems && meta.totalItems < 1000;
    const fetchedAllItems = reasonableTotalItems && totalFetched >= meta.totalItems;

    const result = lastPageEmpty || lastPageIncomplete || reachedLastPage || fetchedAllItems;

    return result;
  }, [popularData]);

  // Fetch latest posts if:
  // 1. Popular posts are exhausted, OR
  // 2. We have less than 10 popular posts (to fill up to at least 10 posts on initial load)
  // Include popularPostIds in queryKey to ensure fresh filtering when popular posts change
  // Note: We allow queryEnabled even
  // if popularPostIds is empty (e.g., if popular feed returned 0 posts)
  // The filtering will just be a no-op in that case
  // Note: We'll compute hasEnoughPopularPosts
  // after popularList is defined, but for now use a temporary check

  const {
    data: latestDataForHot,
    isLoading: latestForHotLoading,
    error: latestForHotError,
    refetch: refetchLatestForHot,
    fetchNextPage: fetchNextLatestForHot,
    hasNextPage: hasMoreLatestForHot,
    isFetchingNextPage: fetchingMoreLatestForHot,
  } = useInfiniteQuery({
    enabled: sortBy === 'hot' && (popularExhausted || (popularData?.pages ? ((popularData.pages as any[]) || []).flatMap((page: any) => page?.items ?? []).length < 10 : false)),
    queryKey: ['latest-posts-for-hot', { limit: 10, excludeIds: Array.from(popularPostIds).sort().join(','), language: languageParam }],
    queryFn: async ({ pageParam = 1 }) => {
      // Get fresh popularPostIds from the current popularData
      const currentPopularIds = new Set<string>();
      if (popularData?.pages) {
        popularData.pages.forEach((page: any) => {
          if (page?.items) {
            page.items.forEach((item: any) => {
              if (item?.id) currentPopularIds.add(String(item.id));
            });
          }
        });
      }

      const response = await SuperheroApi.listPosts({
        limit: 10,
        page: pageParam,
        orderBy: 'created_at',
        orderDirection: 'DESC',
        search: '',
        language: languageParam,
      }) as unknown as PostApiResponse;

      // Filter out popular posts on the frontend using current popularPostIds
      const filteredItems = response.items
        .filter((item: any) => !currentPopularIds.has(String(item.id)));

      return {
        ...response,
        items: filteredItems,
      } as PostApiResponse;
    },
    getNextPageParam: (lastPage) => {
      const meta = lastPage?.meta;

      // Always continue fetching based on the original API pagination metadata
      // Don't stop just because filtered items are empty - we need to skip past popular posts
      const hasMore = meta?.currentPage && meta?.totalPages && meta.currentPage < meta.totalPages;

      const nextPage = hasMore ? meta.currentPage + 1 : undefined;

      return nextPage;
    },
    initialPageParam: 1,
  });

  // Derived state: posts list (deduplicated by ID)
  const list = useMemo(() => {
    const allItems = latestData?.pages
      ? ((latestData.pages as any[]) || []).flatMap((page: any) => page?.items ?? [])
      : [];
    // Deduplicate within the list itself (in case backend returns duplicates across pages)
    const seenIds = new Set<string>();
    return allItems.filter((item: any) => {
      const id = String(item?.id || '');
      if (!id || seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });
  }, [latestData]);

  const popularList = useMemo(
    () => (popularData?.pages
      ? ((popularData.pages as any[]) || []).flatMap((page: any) => page?.items ?? [])
      : []),
    [popularData],
  );

  // Check if we have enough popular posts (at least 10) to fill the initial view
  const hasEnoughPopularPosts = popularList.length >= 10;

  // Update queryEnabled to also enable if we don't have enough popular posts
  // This enables the query immediately if we have less than 10 popular posts
  const queryEnabledWithEnoughPosts = sortBy === 'hot' && (popularExhausted || !hasEnoughPopularPosts);

  // Latest posts for hot feed (filtered to exclude popular ones)
  const latestListForHot = useMemo(() => {
    if (!latestDataForHot?.pages) return [];
    const allItems = ((latestDataForHot.pages as any[]) || [])
      .flatMap((page: any) => page?.items ?? []);
    // Additional deduplication and filtering (in case backend returns popular posts)
    const seenIds = new Set<string>();
    const filtered = allItems.filter((item: any) => {
      const id = String(item?.id || '');
      if (!id || seenIds.has(id) || popularPostIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });

    return filtered;
  }, [latestDataForHot, popularPostIds]);

  // Auto-fetch latest posts if we have less than 10 popular posts and haven't fetched yet
  useEffect(() => {
    const popularListLength = popularData?.pages
      ? ((popularData.pages as any[]) || []).flatMap((page: any) => page?.items ?? []).length
      : 0;
    // Check if latestDataForHot hasn't been fetched yet (undefined or empty pages array)
    // Use falsy check instead of === 0 because undefined !== 0
    const hasNotFetchedLatest = !latestDataForHot?.pages || latestDataForHot.pages.length === 0;
    if (sortBy === 'hot' && queryEnabledWithEnoughPosts && popularListLength < 10 && hasNotFetchedLatest && !fetchingMoreLatestForHot && hasMoreLatestForHot) {
      fetchNextLatestForHot();
    }
  }, [
    sortBy,
    queryEnabledWithEnoughPosts,
    popularData,
    popularExhausted,
    latestDataForHot,
    fetchingMoreLatestForHot,
    hasMoreLatestForHot,
    fetchNextLatestForHot,
    hasEnoughPopularPosts,
  ]);

  const selectedTopics = byInterest ? interests : undefined;
  // Both filtered feeds share pagination and rendering, with separate query keys.
  const {
    items: followingList,
    followsNobody,
    isLoading: followingLoading,
    error: followingError,
    hasNextPage: hasMoreFollowing,
    isFetchingNextPage: fetchingMoreFollowing,
    fetchNextPage: fetchNextFollowing,
    refetch: refetchFollowing,
  } = useFollowingFeed(activeAccount, languageParam, isFilteredFeed, selectedTopics);

  // Track if we have data from both queries (cached or fresh)
  // This ensures posts and activities appear together, not incrementally
  // Show cached data immediately if available
  const bothQueriesReady = useMemo(() => {
    if (sortBy === 'hot') {
      return true; // Hot feed doesn't need this check
    }
    if (languageParam) return !!latestData?.pages.length;

    // Check if we have data from queries (from cache or fresh)
    const hasPostsData = latestData && latestData.pages.length > 0;
    const hasActivitiesData = activitiesPages && activitiesPages.pages.length > 0;

    // Also check React Query cache directly for cached data (even if queries are disabled)
    const cachedPosts = queryClient.getQueryData(['posts', {
      limit: 10, sortBy: 'latest', filterBy: 'all', language: languageParam,
    }])
      || queryClient.getQueryData(['posts', {
        limit: 10, sortBy, filterBy, language: languageParam,
      }]);
    const cachedActivities = queryClient.getQueryData(['home-activities']);

    const hasCachedPostsData = cachedPosts && (cachedPosts as any)?.pages?.length > 0;
    const hasCachedActivitiesData = (
      cachedActivities && (cachedActivities as any)?.pages?.length > 0
    );

    // If we have data from queries OR cached data, show it
    if ((hasPostsData || hasCachedPostsData) && (hasActivitiesData || hasCachedActivitiesData)) {
      return true;
    }

    return false;
  }, [sortBy, latestData, activitiesPages, queryClient, filterBy, languageParam]);

  // Combine posts with token-created events and sort by created_at DESC
  const combinedList = useMemo<FeedItem[]>(() => {
    if (sortBy === 'following' || sortBy === 'interests') return followingList;
    if (sortBy === 'hot') {
      // For hot: popular posts first, then latest posts (filtered to exclude popular ones)
      const combined = [...popularList, ...latestListForHot];
      return combined;
    }

    // Activities and trades have no detected post language. They belong to the
    // All languages feed, and must not conceal an empty filtered post result.
    if (languageParam) return list;

    // For latest feed: use cached data if queries don't have data yet
    // This ensures cached/prefetched data shows immediately
    let postsToUse = list;
    let activitiesToUse = activityList;
    const tradesToUse = tradeList;

    // If queries don't have data yet, try to get cached data
    if ((!latestData || latestData.pages.length === 0) && bothQueriesReady) {
      const cachedPosts = queryClient.getQueryData<any>(['posts', {
        limit: 10, sortBy: 'latest', filterBy: 'all', language: languageParam,
      }])
        || queryClient.getQueryData<any>(['posts', {
          limit: 10, sortBy, filterBy, language: languageParam,
        }]);

      if (cachedPosts?.pages) {
        postsToUse = (cachedPosts.pages as any[]).flatMap((page: any) => page?.items ?? []);
      }
    }

    if ((!activitiesPages || activitiesPages.pages.length === 0) && bothQueriesReady) {
      const cachedActivities = queryClient.getQueryData<any>(['home-activities']);
      if (cachedActivities?.pages) {
        activitiesToUse = (cachedActivities.pages as PostDto[][]).flatMap((p) => p);
      }
    }

    // Only show combined list when both queries are ready (have data from queries or cache)
    if (!bothQueriesReady) {
      return [];
    }

    // Default path: interleave activities and latest, sorted by created_at desc
    // Deduplicate by post ID to avoid showing the same post twice
    const seenIds = new Set<string>();
    const merged: PostDto[] = [];

    // Add activities first, then regular posts, skipping duplicates
    // eslint-disable-next-line no-restricted-syntax
    for (const item of [...activitiesToUse, ...tradesToUse, ...postsToUse]) {
      const id = String(item?.id || '');
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        merged.push(item);
      }
    }

    return merged.sort((a: any, b: any) => {
      const at = new Date(a?.created_at || 0).getTime();
      const bt = new Date(b?.created_at || 0).getTime();
      return bt - at;
    });
  }, [
    list,
    activityList,
    tradeList,
    sortBy,
    popularList,
    latestListForHot,
    bothQueriesReady,
    latestData,
    activitiesPages, queryClient, filterBy, languageParam,
    followingList,
  ]);

  // Memoized filtered list
  const filteredAndSortedList = useMemo(() => {
    let filtered = [...combinedList];

    if (filterBy === 'withMedia') {
      filtered = filtered.filter(
        (item) => !isTradeItem(item)
          && (item as PostDto).media
          && Array.isArray((item as PostDto).media)
          && (item as PostDto).media.length > 0,
      );
    } else if (filterBy === 'withComments') {
      filtered = filtered.filter((item) => (
        !isTradeItem(item) && ((item as PostDto).total_comments ?? 0) > 0
      ));
    }

    return filtered;
  }, [combinedList, filterBy, isTradeItem]);

  // Memoized event handlers for better performance
  const handleSortChange = useCallback(
    (newSortBy: string) => {
      // Prevent switching to "hot" if popular feed is disabled
      if (!popularFeedEnabled && newSortBy === 'hot') {
        return;
      }

      // Only clear cache when switching FROM "latest" to something else
      // When switching TO "latest", keep cached data and just add new items
      if (sortBy === 'latest' && newSortBy !== 'latest') {
        queryClient.removeQueries({ queryKey: ['posts'], exact: false });
        queryClient.removeQueries({ queryKey: ['home-activities'], exact: false });
      }

      // Always clear popular posts cache when switching away from hot
      if (sortBy === 'hot' && newSortBy !== 'hot') {
        queryClient.removeQueries({ queryKey: ['popular-posts'], exact: false });
      }

      if (newSortBy === 'hot') {
        navigate('/?sortBy=hot');
      } else {
        navigate(`/?sortBy=${newSortBy}`);
      }
    },
    [navigate, queryClient, popularFeedEnabled, sortBy],
  );

  // New posts by others: poll the newest page and offer a pill instead of
  // inserting them, so the feed never jumps under the reader.
  const feedPostsShown = useMemo(
    () => (sortBy === 'hot' ? [...popularList, ...latestListForHot] : list),
    [sortBy, popularList, latestListForHot, list],
  );
  const { count: newPostsCount, acknowledge: acknowledgeNewPosts } = useNewPostsWatcher({
    enabled: !isFilteredFeed && (sortBy === 'hot' ? !!popularData?.pages.length : !!latestData?.pages.length),
    language: languageParam,
    knownPosts: feedPostsShown as any[],
  });
  const handleShowNewPosts = useCallback(() => {
    acknowledgeNewPosts();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (sortBy === 'hot') {
      // New posts have no ranking yet: show them in the chronological feed.
      handleSortChange('latest');
      return;
    }
    refetchLatest();
    if (!languageParam) refetchActivities();
  }, [
    acknowledgeNewPosts, sortBy, handleSortChange, refetchLatest, refetchActivities, languageParam,
  ]);

  const handleItemClick = useCallback(
    (idOrSlug: string) => {
      const idStr = String(idOrSlug);
      const feedUrl = `${location.pathname}${location.search}`;
      if (idStr.startsWith('token-created:')) {
        const parts = idStr.replace(/_v3$/, '').split(':');
        const tokenNameEnc = parts[1] || '';
        const tokenName = decodeURIComponent(tokenNameEnc);
        navigate(`/trends/tokens/${tokenName}`, { state: { fromFeedUrl: feedUrl } });
        return;
      }
      // Save current feed scroll position before leaving only for post detail
      try {
        sessionStorage.setItem('feedScrollY', String(window.scrollY || 0));
        // Prefer storing an ID that matches an existing DOM element.
        // The post DOM id uses the raw `item.id` which often includes a `_v3` suffix.
        // `idStr` may be a slug or an id with the suffix stripped; check both
        // and store the variant that exists in the current document so restore works.
        let targetToStore = idStr;
        // If an element exists for the given id, use it. Otherwise try the `_v3` variant.
        if (!document.getElementById(`post-${targetToStore}`) && !targetToStore.endsWith('_v3')) {
          const withV3 = `${targetToStore}_v3`;
          if (document.getElementById(`post-${withV3}`)) targetToStore = withV3;
        }
        sessionStorage.setItem('feedScrollTargetId', targetToStore);
      } catch {
        // ignore
      }
      navigate(`/post/${idStr.replace(/_v3$/, '')}`, { state: { fromFeedUrl: feedUrl } });
    },
    [navigate, location.pathname, location.search],
  );

  const hotInitialLoading = popularLoading
    || (popularList.length === 0 && latestForHotLoading);
  const latestInitialLoading = languageParam
    ? latestLoading
    : (!bothQueriesReady && (latestLoading || activitiesLoading));
  let initialLoading = sortBy === 'hot' ? hotInitialLoading : latestInitialLoading;
  if (isFilteredFeed) initialLoading = followingLoading;

  // Hot's latest-post backfill only runs once popular is exhausted, so its
  // failure is a feed error only while nothing is on screen. With popular items
  // already rendered it must not paint an error state over them — and leaving
  // `feedError` clear here keeps the load-more button, which is how it retries.
  let feedError = sortBy === 'hot'
    ? popularError || (popularList.length === 0 ? latestForHotError : undefined)
    : latestError;
  let hasMoreFeedItems = sortBy === 'hot'
    ? hasMorePopular || hasMoreLatestForHot
    : hasMoreLatest || (!languageParam && hasMoreActivities);
  let fetchingMoreFeedItems = sortBy === 'hot'
    ? fetchingMorePopular || fetchingMoreLatestForHot
    : fetchingMoreLatest || fetchingMoreActivities;
  if (isFilteredFeed) {
    feedError = followingError;
    hasMoreFeedItems = hasMoreFollowing;
    fetchingMoreFeedItems = fetchingMoreFollowing;
  }

  // An empty response is distinct from a pending or failed request, including
  // Hot's latest-post backfill. Keep the language control available in every state.
  const renderEmptyState = () => {
    if (feedError) {
      const onRetry = () => {
        if (isFilteredFeed) refetchFollowing();
        else if (sortBy !== 'hot') refetchLatest();
        else if (popularError) refetchPopular();
        else refetchLatestForHot();
      };
      return languageParam ? (
        <PostLanguageErrorState
          language={languageParam}
          onRetry={onRetry}
          onShowAll={() => setLanguageFilter('all')}
        />
      ) : <EmptyState type="error" onRetry={onRetry} />;
    }
    if (filteredAndSortedList.length > 0) return null;
    if (initialLoading) {
      return (
        <div className="w-full flex flex-col gap-2" role="status" aria-label={t('emptyState.loadingPosts')}>
          {Array.from({ length: 3 }, (_, i) => <PostSkeleton key={`skeleton-${i}`} />)}
        </div>
      );
    }
    // A language filter also hides followed accounts' posts in other languages,
    // so "they haven't posted" is only true without one.
    if (byInterest && !languageParam) {
      return (
        <div className="sh-topics-empty">
          <p>{t('common:welcome.quiet')}</p>
          <button type="button" onClick={() => handleSortChange('latest')}>{t('common:welcome.allPosts')}</button>
        </div>
      );
    }
    if (isFilteredFeed && (followsNobody || !languageParam)) {
      return (
        <EmptyState
          type="empty"
          title={followsNobody ? t('sortControls.followingEmptyNoFollows') : t('sortControls.followingEmptyNoPosts')}
        />
      );
    }
    if (languageParam) {
      return (
        <PostLanguageEmptyState
          language={languageParam}
          onShowAll={() => setLanguageFilter('all')}
        />
      );
    }
    return <EmptyState type="empty" />;
  };

  // Collapsible groups state keyed by first item id in the group
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const toggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  // Grouped render: collapse consecutive token-created items (>3) with a toggle pill
  const renderPostItem = useCallback(
    (post: PostDto) => (
      <ReplyToFeedItem
        key={post.id}
        item={post}
        homePreview={isHomepage}
        commentCount={post.total_comments ?? 0}
        allowInlineRepliesToggle={false}
        onOpenPost={handleItemClick}
      />
    ),
    [handleItemClick, isHomepage],
  );

  const renderFeedItems = useMemo(() => {
    const nodes: React.ReactNode[] = [];
    let i = 0;
    let renderedCount = 0;
    const rng = createSeededRandom(trendingInsertSeed.current);
    let nextInsertAt = 2;
    let trendingPage = 1;

    const maybeInsertTrending = () => {
      if (renderedCount === nextInsertAt) {
        if (trendingPage > 1 || showInlineTrends) {
          nodes.push(
            <TrendingAssetsFeedItem key={`trending-assets-${renderedCount}`} page={trendingPage} />,
          );
        }
        const step = 7 + Math.floor(rng() * 9);
        nextInsertAt += step;
        trendingPage += 1;
      }
    };

    // Inline onboarding nudge, injected once near the top of the feed. The card
    // self-hides when the user has no pending onboarding steps.
    let onboardingInserted = false;
    const maybeInsertOnboarding = () => {
      if (!onboardingInserted && renderedCount === 1) {
        onboardingInserted = true;
        nodes.push(<RewardsOnboarding key="rewards-onboarding-feed" variant="feed" />);
      }
    };

    while (i < filteredAndSortedList.length) {
      const item = filteredAndSortedList[i];
      if (isTradeItem(item)) {
        maybeInsertTrending();
        maybeInsertOnboarding();
        nodes.push(
          <TradeActivityItem key={item.id} item={item} />,
        );
        i += 1;
        renderedCount += 1;
        // eslint-disable-next-line no-continue
        continue;
      }
      const postId = (item as PostDto).id;
      const isTokenCreated = String(postId).startsWith('token-created:');

      if (!isTokenCreated) {
        maybeInsertTrending();
        maybeInsertOnboarding();
        nodes.push(renderPostItem(item as PostDto));
        i += 1;
        renderedCount += 1;
        // eslint-disable-next-line no-continue
        continue;
      }

      // Collect consecutive token-created items into a group
      const startIndex = i;
      const groupItems: PostDto[] = [];
      while (
        i < filteredAndSortedList.length
        && !isTradeItem(filteredAndSortedList[i] as FeedItem)
        && String((filteredAndSortedList[i] as PostDto).id).startsWith('token-created:')
      ) {
        groupItems.push(filteredAndSortedList[i] as PostDto);
        i += 1;
      }

      const groupId = String(groupItems[0]?.id || `group-${startIndex}`);
      const collapsed = groupItems.length > 3 && !expandedGroups.has(groupId);
      const visibleCount = collapsed ? 3 : groupItems.length;

      for (let j = 0; j < visibleCount; j += 1) {
        maybeInsertTrending();
        maybeInsertOnboarding();
        const gi = groupItems[j];
        const isLastVisible = j === visibleCount - 1;
        // on mobile, never show lines between items, only at the end
        const hideDivider = !isLastVisible;
        const hasMultiple = visibleCount > 1;
        const isFirstVisible = j === 0;
        const isMiddle = j > 0 && !isLastVisible;
        // Middle items should always be compact (py-1) on mobile;
        // first/last keep default, with special edges.
        const mobileTight = isMiddle;
        const mobileNoTopPadding = false; // keep a minimal top (we'll use tight variants instead)
        // keep a minimal bottom (we'll use tight variants instead)
        const mobileNoBottomPadding = false;
        const mobileTightTop = hasMultiple && isLastVisible; // last: pt-0.5
        const mobileTightBottom = hasMultiple && isFirstVisible; // first: pb-0.5
        const footer = isLastVisible && groupItems.length > 3 ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); toggleGroup(groupId); }}
            onMouseDown={(e) => e.stopPropagation()}
            className="inline-flex items-center justify-center text-[13px] px-2 py-1 bg-transparent border-0 text-white/80 hover:text-white outline-none focus:outline-none shadow-none ring-0 focus:ring-0 appearance-none [text-shadow:none]"
            style={{
              WebkitTapHighlightColor: 'transparent', filter: 'none', WebkitAppearance: 'none', background: 'transparent', boxShadow: 'none',
            }}
            aria-expanded={!collapsed}
          >
            {collapsed ? t('showMore', { count: groupItems.length - 3 }) : t('showLess')}
          </button>
        ) : undefined;
        nodes.push(
          <TokenCreatedActivityItem
            key={gi.id}
            item={gi}
            hideMobileDivider={hideDivider}
            mobileTight={mobileTight}
            mobileNoTopPadding={mobileNoTopPadding}
            mobileNoBottomPadding={mobileNoBottomPadding}
            mobileTightTop={mobileTightTop}
            mobileTightBottom={mobileTightBottom}
            footer={footer}
          />,
        );
        renderedCount += 1;
      }

      if (groupItems.length > 3) {
        // Expanded state: render Show less as its own small row (desktop + mobile)
        nodes.push(
          <div key={`${groupId}-toggle-expanded`} className="hidden md:block w-full px-2 md:px-0">
            <button
              type="button"
              onClick={() => toggleGroup(groupId)}
              className="w-full md:w-auto mx-auto flex items-center justify-center text-[13px] md:text-xs px-3 py-2 md:px-0 md:py-0 bg-transparent border-0 text-white/80 hover:text-white transition-colors outline-none focus:outline-none shadow-none ring-0 focus:ring-0 appearance-none [text-shadow:none]"
              style={{
                WebkitTapHighlightColor: 'transparent', filter: 'none', WebkitAppearance: 'none', background: 'transparent', boxShadow: 'none',
              }}
              aria-expanded={!collapsed}
            >
              {collapsed ? t('showMore', { count: groupItems.length - 3 }) : t('showLess')}
            </button>
          </div>,
        );
      }
    }
    return nodes;
  }, [
    filteredAndSortedList, isTradeItem, expandedGroups, renderPostItem,
    toggleGroup, t, showInlineTrends,
  ]);

  const renderHotFeedItems = useMemo(() => {
    const nodes: React.ReactNode[] = [];
    let renderedCount = 0;
    const rng = createSeededRandom(trendingInsertSeed.current);
    let nextInsertAt = 2;
    let trendingPage = 1;

    const maybeInsertTrending = () => {
      if (renderedCount === nextInsertAt) {
        if (trendingPage > 1 || showInlineTrends) {
          nodes.push(
            <TrendingAssetsFeedItem key={`trending-assets-hot-${renderedCount}`} page={trendingPage} />,
          );
        }
        const step = 7 + Math.floor(rng() * 9);
        nextInsertAt += step;
        trendingPage += 1;
      }
    };

    // eslint-disable-next-line no-restricted-syntax
    for (const item of filteredAndSortedList) {
      maybeInsertTrending();
      if (renderedCount === 1) {
        nodes.push(<RewardsOnboarding key="rewards-onboarding-hot" variant="feed" />);
      }
      nodes.push(renderPostItem(item as PostDto));
      renderedCount += 1;
    }

    return nodes;
  }, [filteredAndSortedList, renderPostItem, showInlineTrends]);

  // Preload PostDetail chunk to avoid first-click lazy load delay
  useEffect(() => {
    // Vite supports preloading dynamic chunks via import()
    import('./PostDetail').catch(() => { });
  }, []);

  // Restore scroll position when returning from detail pages
  useEffect(() => {
    const targetId = sessionStorage.getItem('feedScrollTargetId');
    if (targetId) {
      requestAnimationFrame(() => {
        // Try direct match, then try appending `_v3`, then try stripping `_v3`.
        const el = document.getElementById(`post-${targetId}`)
          || document.getElementById(`post-${targetId}_v3`)
          || document.getElementById(`post-${String(targetId).replace(/_v3$/, '')}`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
        } else {
          const saved = sessionStorage.getItem('feedScrollY');
          const savedY = saved ? Number(saved) : 0;
          if (!Number.isNaN(savedY) && savedY > 0) window.scrollTo(0, savedY);
        }
        sessionStorage.removeItem('feedScrollTargetId');
        sessionStorage.removeItem('feedScrollY');
      });
      return;
    }

    const saved = sessionStorage.getItem('feedScrollY');
    const savedY = saved ? Number(saved) : 0;
    if (!Number.isNaN(savedY) && savedY > 0) {
      requestAnimationFrame(() => window.scrollTo(0, savedY));
      // Clear after restoring to avoid stale restores
      sessionStorage.removeItem('feedScrollY');
    }
  }, []);

  // Auto-load more when reaching bottom using IntersectionObserver (all screens)
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const fetchingRef = useRef(false);
  const [showLoadMore, setShowLoadMore] = useState(false);
  useEffect(() => { setShowLoadMore(false); }, [sortBy, languageParam]);
  useEffect(() => {
    if (initialLoading || feedError || !hasMoreFeedItems) return;
    if (!('IntersectionObserver' in window)) return;
    const sentinel = sentinelRef.current;
    if (!sentinel) {
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (!entry.isIntersecting || fetchingRef.current) {
        return;
      }

      // Prevent multiple simultaneous fetches
      if (fetchingRef.current) {
        return;
      }

      setShowLoadMore(true);
      fetchingRef.current = true;
      const tasks: Promise<any>[] = [];
      if (isFilteredFeed) {
        if (hasMoreFollowing && !fetchingMoreFollowing) tasks.push(fetchNextFollowing());
      } else if (sortBy === 'hot') {
        const lastPage = popularData?.pages?.[popularData.pages.length - 1];
        const manualHasMore = (
          lastPage?.meta?.currentPage
          && lastPage?.meta?.totalPages
          && lastPage.meta.currentPage < lastPage.meta.totalPages
        );

        // If popular posts are exhausted or we don't have enough,
        // fetch latest posts (prioritize this)
        if ((popularExhausted || !hasEnoughPopularPosts) && queryEnabledWithEnoughPosts) {
          // Only fetch if query is enabled, not currently fetching, and there are more pages
          if (hasMoreLatestForHot && !fetchingMoreLatestForHot) {
            tasks.push(fetchNextLatestForHot());
          }
        } else if (
          !popularExhausted
          && hasEnoughPopularPosts
          && (hasMorePopular || manualHasMore)
          && !fetchingMorePopular
        ) {
          // Try to fetch popular posts if there are more and we have enough already
          tasks.push(fetchNextPopular());
        }
      } else {
        if (hasMoreLatest && !fetchingMoreLatest) tasks.push(fetchNextLatest());
        if (!languageParam && hasMoreActivities && !fetchingMoreActivities) {
          tasks.push(fetchNextActivities());
        }
      }
      Promise.all(tasks).finally(() => {
        fetchingRef.current = false;
      });
    }, { root: null, rootMargin: '800px 0px', threshold: 0.01 });
    observer.observe(sentinel);
    // eslint-disable-next-line consistent-return
    return () => {
      observer.disconnect();
    };
  }, [
    initialLoading,
    feedError,
    hasMoreFeedItems,
    sortBy,
    languageParam,
    isFilteredFeed,
    hasMoreFollowing,
    fetchingMoreFollowing,
    fetchNextFollowing,
    // latest
    hasMoreLatest,
    fetchingMoreLatest,
    fetchNextLatest,
    // activities
    hasMoreActivities,
    fetchingMoreActivities,
    fetchNextActivities,
    // popular
    hasMorePopular,
    fetchingMorePopular,
    fetchNextPopular,
    popularData, // Add popularData to dependencies so manualHasMore uses latest data
    popularExhausted,
    hasMoreLatestForHot,
    fetchingMoreLatestForHot,
    fetchNextLatestForHot,
    queryEnabledWithEnoughPosts, // Add queryEnabledWithEnoughPosts to dependencies
    hasEnoughPopularPosts, // Add hasEnoughPopularPosts to dependencies
    latestDataForHot, // Add latestDataForHot to dependencies
  ]);

  const content = (
    <div className="sh-feed w-full">
      {isHomepage && (
        <Head
          title={t('feedPageTitle')}
          description={t('explore:feedDescription')}
          canonicalPath="/"
        />
      )}

      {isHomepage && !interests.length && !openFromLink && !editorOpen && (
        <FeedIntro connected={!!activeAccount} onCompose={() => setEditorOpen(true)} />
      )}
      {isHomepage && interests.length > 0 && !editorOpen && (
        <div className="sh-topics">
          <button type="button" aria-pressed={byInterest} onClick={() => handleSortChange('interests')}>
            {t('common:welcome.myTopics')}
          </button>
          <div className="sh-topic-links">
            {interests.map((tag) => (
              <Link key={tag} dir="ltr" to={`/trends/tokens/${encodeURIComponent(tag)}`}>{`#${tag}`}</Link>
            ))}
          </div>
          <Link to="/welcome?topics=1">{t('common:welcome.edit')}</Link>
        </div>
      )}
      {isHomepage && !interests.length && !editorOpen && (
        <Link className="sh-topic-start" to="/welcome?topics=1">
          <span>{t('common:personal.pick')}</span>
          <span aria-hidden="true">＋</span>
        </Link>
      )}
      <SortControls
        sortBy={sortBy}
        onSortChange={handleSortChange}
        popularFeedEnabled={popularFeedEnabled}
        showFollowing={followingAvailable}
        onToggleEditor={toggleEditor}
        editorOpen={editorOpen}
      />

      {/* Keep the editor mounted so collapsing a draft preserves its text and attachments. */}
      <div id="feed-composer" hidden={!editorOpen} className="mt-3">
        {mountComposer && (
          <React.Suspense fallback={<div className="h-40 animate-pulse bg-white/5 rounded-xl" />}>
            <CreatePost
              compactMobile={isHomepage}
              onSuccess={() => {
                // onPostCreated may have changed the sort before this callback runs.
                const currentSortBy = sortByRef.current;
                if (currentSortBy === 'hot') {
                  refetchPopular();
                } else if (currentSortBy === 'interests') {
                  refetchFollowing();
                } else if (currentSortBy !== 'following') {
                  refetchLatest();
                }
              }}
              onPostCreated={(postId = null) => {
                if (postId) {
                  navigate(`/post/${postId}`);
                } else if (sortBy === 'hot') {
                  handleSortChange('latest');
                  // Update ref immediately so onSuccess callback sees the new value
                  sortByRef.current = 'latest';
                }
              }}
              autoFocus={editorOpen}
            />
          </React.Suspense>
        )}
      </div>

      <NewPostsPill count={newPostsCount} onClick={handleShowNewPosts} />
      <div className="sh-feed__stream w-full flex flex-col">
        {renderEmptyState()}
        {/* Non-hot: existing renderer - show feed if we have data, even while refetching */}
        {sortBy === 'latest' && (latestData?.pages.length > 0 || activityList.length > 0) && renderFeedItems}

        {/* Following: plain newest-first posts from followed accounts */}
        {isFilteredFeed && filteredAndSortedList.map((item) => renderPostItem(item as PostDto))}

        {/* Hot: render popular posts (which seamlessly includes
        recent posts after popular posts are exhausted) */}
        {sortBy === 'hot' && (popularData?.pages.length > 0 || latestDataForHot?.pages.length > 0) && (
          renderHotFeedItems
        )}
      </div>

      {/* Load more button (desktop) */}
      {!initialLoading && !feedError && hasMoreFeedItems && (
        <>
          {/* The desktop load more button shows its own spinner */}
          {fetchingMoreFeedItems && (
            <div
              className={`flex justify-center py-4${showLoadMore ? ' md:hidden' : ''}`}
              role="status"
              aria-label={t('emptyState.loadingPosts')}
            >
              <Spinner className="w-6 h-6" />
            </div>
          )}
          {/* Desktop: explicit load more button */}
          {showLoadMore && (
            <div className="hidden md:block p-4 md:p-6 text-center">
              <AeButton
                loading={fetchingMoreFeedItems}
                onClick={async () => {
                  if (isFilteredFeed) {
                    if (hasMoreFollowing && !fetchingMoreFollowing) await fetchNextFollowing();
                    return;
                  }
                  if (sortBy === 'hot') {
                    const lastPage = popularData?.pages?.[popularData.pages.length - 1];
                    const manualHasMore = (
                      lastPage?.meta?.currentPage
                      && lastPage?.meta?.totalPages
                      && lastPage.meta.currentPage < lastPage.meta.totalPages
                    );
                    // If popular posts are exhausted or we don't have enough,
                    // fetch latest posts (prioritize this)
                    if (
                      (popularExhausted || !hasEnoughPopularPosts)
                      && queryEnabledWithEnoughPosts
                    ) {
                      // Only fetch if query is enabled, not currently fetching,
                      // and there are more pages
                      if (hasMoreLatestForHot && !fetchingMoreLatestForHot) {
                        await fetchNextLatestForHot();
                      }
                    } else if (
                      !popularExhausted
                      && hasEnoughPopularPosts
                      && (hasMorePopular || manualHasMore)
                      && !fetchingMorePopular) {
                      // Try to fetch popular posts if there are more and we have enough already
                      await fetchNextPopular();
                    }
                    return;
                  }
                  const tasks: Promise<any>[] = [];
                  if (hasMoreLatest && !fetchingMoreLatest) tasks.push(fetchNextLatest());
                  if (!languageParam && hasMoreActivities && !fetchingMoreActivities) {
                    tasks.push(fetchNextActivities());
                  }
                  if (tasks.length > 0) await Promise.all(tasks);
                }}
                className="bg-gradient-to-br from-white/10 to-white/5 border border-white/15 rounded-xl px-6 py-3 font-medium transition-all duration-300 ease-cubic-bezier hover:from-white/15 hover:to-white/10 hover:border-white/25 hover:-translate-y-0.5"
              >
                {t('loadMore')}
              </AeButton>
            </div>
          )}
          {/* Auto-load sentinel for all breakpoints */}
          <div id="feed-infinite-sentinel" className="h-10" ref={sentinelRef} />
        </>
      )}
    </div>
  );

  return standalone ? (
    <Shell right={<RightRail />} containerClassName="max-w-[1080px] mx-auto">
      {content}
    </Shell>
  ) : (
    content
  );
};

export default FeedList;
