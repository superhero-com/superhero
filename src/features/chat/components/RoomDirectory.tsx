import { useState } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  ArrowRight, ChevronRight, Headphones, Search, X,
} from 'lucide-react';
import { TokensService, type TokenDto } from '@/api/generated';
import { Tag } from '@/components/layout/app-header/InkIcons';
import { useDebouncedTrimmedSearch } from '@/hooks/useDebouncedValue';
import { useGatedRooms } from '../hooks/useGatedRooms';
import { RoomStatusChip } from './RoomStatusChip';

interface CommunityPage {
  items: TokenDto[];
  meta: { totalPages: number };
}

export const useChatCommunity = (address: string) => useQuery({
  queryKey: ['TokensService.findByAddress', address],
  queryFn: () => TokensService.findByAddress({ address }),
  enabled: !!address,
  staleTime: 60_000,
  retry: false,
});

const roomPath = (saleAddress: string) => `/chat/${encodeURIComponent(saleAddress)}`;

export const FeaturedRoom = () => {
  const { data, isLoading, refetch } = useChatCommunity('MUSIC');
  const { rooms } = useGatedRooms();
  const member = rooms.some((room) => room.sale_address === data?.sale_address && room.readable);
  return (
    <section className="chat-feature" aria-label="Featured room">
      <img src="/manifesto/chat.webp" alt="" fetchPriority="high" />
      <div>
        <span className="chat-kicker">
          <Headphones size={15} aria-hidden />
          Featured room
        </span>
        <h2>#MUSIC</h2>
        <p>What’s on repeat? Swap tracks and plan the next gig.</p>
        {data?.sale_address ? (
          <Link className="chat-action" to={roomPath(data.sale_address)}>
            {member ? 'Open room' : 'Explore room'}
            <ArrowRight size={17} aria-hidden />
          </Link>
        ) : (
          <button className="chat-action" type="button" disabled={isLoading} onClick={() => refetch()}>
            {isLoading ? 'Finding room…' : 'Retry #MUSIC'}
          </button>
        )}
      </div>
    </section>
  );
};

export const RoomDirectory = () => {
  const [value, setValue] = useState('');
  const term = value.trim().replace(/^#+/, '').trim();
  const search = useDebouncedTrimmedSearch(term, 250);
  const { rooms } = useGatedRooms();
  const {
    data, isLoading, isError, refetch, fetchNextPage, isFetchingNextPage, hasNextPage,
  } = useInfiniteQuery({
    queryKey: ['chat', 'discover', search],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => (await TokensService.listAll({
      search: search || undefined,
      orderBy: 'trending_score',
      orderDirection: 'DESC',
      page: pageParam,
      limit: 6,
    })) as CommunityPage,
    getNextPageParam: (last, _, page) => (last.meta?.totalPages > page ? page + 1 : undefined),
    staleTime: 60_000,
    retry: 1,
  });
  const tokens = data?.pages.flatMap((page) => page.items ?? [])
    .filter((token) => token.sale_address && !token.unlisted) ?? [];
  const pending = term !== search || isLoading;
  return (
    <div className="chat-directory">
      <div className="chat-search">
        <Search size={17} aria-hidden />
        <input
          type="search"
          placeholder="Search by hashtag"
          aria-label="Search by hashtag"
          autoCapitalize="none"
          autoCorrect="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {value && <button type="button" aria-label="Clear hashtag" onClick={() => setValue('')}><X size={16} /></button>}
      </div>
      {pending && <p role="status">Finding communities…</p>}
      {!pending && tokens.length === 0 && !isError && <p role="status">No matches. Try another hashtag.</p>}
      {!pending && tokens.map((token) => {
        const room = rooms.find((item) => item.sale_address === token.sale_address);
        const symbol = token.symbol || token.name;
        return (
          <NavLink key={token.sale_address} className="chat-result" to={roomPath(token.sale_address)}>
            <span className="chat-room-avatar" aria-hidden><Tag /></span>
            <span className="chat-result-name">
              <b dir="auto">{`#${symbol}`}</b>
              {' '}
              {token.holders_count != null && (
                <small>{`${token.holders_count.toLocaleString()} token holder${token.holders_count === 1 ? '' : 's'}`}</small>
              )}
            </span>
            {room && <RoomStatusChip room={room} />}
            <ChevronRight size={18} aria-hidden />
          </NavLink>
        );
      })}
      {!pending && isError && (
        <p role="alert">
          Couldn’t load communities.
          {' '}
          <button type="button" onClick={() => refetch()}>Try again</button>
        </p>
      )}
      {!pending && hasNextPage && (
        <button type="button" className="chat-more" disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
          {isFetchingNextPage ? 'Loading…' : 'More communities'}
        </button>
      )}
    </div>
  );
};
