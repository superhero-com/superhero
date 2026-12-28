import { PostsService } from '@/api/generated/services/PostsService';
import ReplyToFeedItem from '@/features/social/components/ReplyToFeedItem';
import { compactTime, fullTimestamp } from '@/utils/time';
import PostSkeleton from '@/features/social/components/PostSkeleton';
import { Link, useNavigate } from 'react-router-dom';
import {
  useEffect, useMemo, useRef, useState, useCallback,
} from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { PostDto } from '@/api/generated';
import { ArrowUpRight, MessageSquare, Rocket } from 'lucide-react';
import { profileHistoryQuery } from './profileLaunchQuery';
import AccountEmptyState from './AccountEmptyState';

interface AccountFeedProps {
  address: string;
  tab: string;
}

const AccountFeed = ({ address, tab }: AccountFeedProps) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  // Infinite activities for this profile (smaller initial batch)
  const {
    data: createdActivitiesPages,
    isLoading: aLoading,
    fetchNextPage: fetchNextActivities,
    hasNextPage: hasMoreActivities,
    isFetchingNextPage: fetchingMoreActivities,
  } = useInfiniteQuery({
    ...profileHistoryQuery(address),
    enabled: !!address && tab === 'feed',
    refetchOnMount: false,
  });

  // Infinite posts for this profile
  const {
    data,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['profile-posts', address],
    enabled: !!address && tab === 'feed',
    initialPageParam: 1,
    queryFn: ({ pageParam = 1 }) => PostsService.listAll({
      accountAddress: address,
      orderBy: 'created_at',
      orderDirection: 'DESC',
      limit: 10,
      page: pageParam,
    }) as any,
    getNextPageParam: (lastPage: any) => {
      if (
        lastPage?.meta?.currentPage
        && lastPage?.meta?.totalPages
        && lastPage.meta.currentPage < lastPage.meta.totalPages
      ) {
        return lastPage.meta.currentPage + 1;
      }
      return undefined;
    },
    refetchOnMount: false, // Use cached data when switching tabs
    staleTime: 30_000, // Consider data fresh for 30 seconds
    // Surface a first-load failure to the profile tab panel's error state; a
    // background refetch that still has cached posts keeps showing them.
    throwOnError: (_error, query) => query.state.data === undefined,
  });

  // A run of launches belongs in one panel. Each link goes straight to its community.
  const combinedList = useMemo(() => {
    const posts: PostDto[] = data?.pages.flatMap((page) => page.items ?? []) ?? [];
    const launches = (createdActivitiesPages?.pages.flat() ?? []).flatMap((token) => {
      const name = token.token_name || token.name;
      if (!name) return [];
      return [{
        launch: name,
        id: token.sale_address || token.address || name,
        created_at: token.created_at,
      }];
    });
    const rows = [...launches, ...posts];
    return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [createdActivitiesPages, data]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const fetchingRef = useRef(false);
  const initialLoading = aLoading || isLoading;
  useEffect(() => {
    let observer: IntersectionObserver | undefined;
    if (tab === 'feed' && !initialLoading && 'IntersectionObserver' in window) {
      const sentinel = sentinelRef.current;
      if (sentinel) {
        observer = new IntersectionObserver((entries) => {
          const entry = entries[0];
          if (!entry.isIntersecting || fetchingRef.current) return;
          fetchingRef.current = true;
          const tasks: Promise<any>[] = [];
          if (hasNextPage && !isFetchingNextPage) tasks.push(fetchNextPage());
          if (hasMoreActivities && !fetchingMoreActivities) tasks.push(fetchNextActivities());
          Promise.all(tasks).finally(() => {
            fetchingRef.current = false;
          });
        }, { root: null, rootMargin: '800px 0px', threshold: 0.01 });
        observer.observe(sentinel);
      }
    }
    return () => {
      if (observer) observer.disconnect();
    };
  }, [
    tab,
    initialLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    hasMoreActivities,
    fetchingMoreActivities,
    fetchNextActivities,
  ]);

  // (no separate effect: activities are handled by the infinite query above)

  // Collapsible groups state keyed by first item id in the group (for token-created runs)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const toggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  const renderItems = useMemo(() => {
    const nodes: React.ReactNode[] = [];
    let i = 0;
    while (i < combinedList.length) {
      const item = combinedList[i];
      if (!('launch' in item)) {
        nodes.push(
          <ReplyToFeedItem
            key={item.id}
            item={item}
            homePreview
            commentCount={item.total_comments ?? 0}
            allowInlineRepliesToggle={false}
            onOpenPost={(slugOrId) => navigate(`/post/${slugOrId.replace(/_v3$/, '')}`)}
          />,
        );
        i += 1;
      } else {
        const launches = [];
        while (i < combinedList.length) {
          const next = combinedList[i];
          if (!('launch' in next)) break;
          launches.push(next);
          i += 1;
        }
        const expanded = expandedGroups.has(item.id);
        nodes.push(
          <section key={item.id} className="hero-launch-group">
            <h3>
              <Rocket size={17} aria-hidden />
              {t('common.account.launchedHashtags')}
            </h3>
            {launches.slice(0, expanded ? undefined : 3).map((launch) => (
              <Link key={launch.id} to={`/trends/tokens/${encodeURIComponent(launch.launch)}`}>
                <bdi>{`#${launch.launch}`}</bdi>
                <time dateTime={launch.created_at} title={fullTimestamp(launch.created_at)}>
                  {compactTime(launch.created_at, i18n.resolvedLanguage)}
                </time>
                <ArrowUpRight size={16} aria-hidden />
              </Link>
            ))}
            {launches.length > 3 && (
              <button type="button" onClick={() => toggleGroup(item.id)} aria-expanded={expanded}>
                {expanded ? t('social.showLess') : t('social.showMore', { count: launches.length - 3 })}
              </button>
            )}
          </section>,
        );
      }
    }
    return nodes;
  }, [combinedList, expandedGroups, navigate, toggleGroup, t, i18n.resolvedLanguage]);

  return (
    <div className="w-full">
      <div className="sh-feed__stream w-full flex flex-col mb-8 md:mb-10">
        {initialLoading ? (
          // Show skeleton loaders while loading
          Array.from({ length: 3 }, (_, i) => <PostSkeleton key={`skeleton-${i}`} />)
        ) : (
          <>
            {renderItems}
            {(hasNextPage || hasMoreActivities) && <div ref={sentinelRef} className="h-10" />}
            {combinedList.length === 0 && (
              <AccountEmptyState
                icon={MessageSquare}
                title={t('common.account.noPostsYet')}
                description={t('common.account.noPostsYetDescription')}
                className="mt-4"
              />
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default AccountFeed;
