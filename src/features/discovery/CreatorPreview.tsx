import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { SuperheroApi } from '@/api/backend';
import { postDetailPath } from '@/features/notifications/notificationNavigation';
import { mentionsSexualViolence } from '@/features/social/preview-warning';
import { FollowCommunity } from '@/features/welcome/FollowCommunity';
import type { TrendPostItem, TrendTokenItem } from '../trending/api/trendsSearch';
import { cacheOptions } from './activityData';

// Only read the selected creator's public work. The full board can contain 100 accounts.
const Preview = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const posts = useQuery({
    ...cacheOptions,
    queryKey: ['discover', 'posts', address],
    queryFn: async () => {
      const page = await SuperheroApi.listPosts({
        accountAddress: address, orderBy: 'total_comments', orderDirection: 'DESC', limit: 5,
      }) as { items: TrendPostItem[] };
      return page.items.filter((item) => item.id && item.sender_address === address
        && item.content
        && !mentionsSexualViolence(item.content)).slice(0, 2);
    },
  });
  const communities = useQuery({
    ...cacheOptions,
    queryKey: ['discover', 'communities', address],
    queryFn: async () => {
      const page = await SuperheroApi.listTokens({
        creatorAddress: address, orderBy: 'holders_count', orderDirection: 'DESC', limit: 3,
      }) as { items: TrendTokenItem[] };
      return page.items.filter((item) => (
        item.creator_address === address && item.name && !item.unlisted
      ));
    },
  });
  return (
    <div className="discover-work">
      {(communities.isPending || posts.isPending) && <p role="status">{t('discovery:loading')}</p>}
      {(communities.isError || posts.isError) && (
        <button
          type="button"
          className="story-button"
          onClick={() => {
            if (posts.isError) posts.refetch();
            if (communities.isError) communities.refetch();
          }}
        >
          {t('pulse.error')}
          {' '}
          {t('discovery:retry')}
        </button>
      )}
      {communities.data?.length === 0 && posts.data?.length === 0 && <p>{t('discover.noPreview')}</p>}
      {!!communities.data?.length && (
        <div>
          <strong>{t('discover.launched')}</strong>
          {communities.data.map(({ name, sale_address: id }) => (
            <span key={id}>
              <Link to={`/trends/tokens/${encodeURIComponent(name)}`}>
                <bdi>
                  #
                  {name}
                </bdi>
              </Link>
              <FollowCommunity compact name={name} />
            </span>
          ))}
        </div>
      )}
      {posts.data?.map((post) => (
        <Link className="discover-excerpt" key={post.id} to={postDetailPath(post.slug || post.id)}>
          <span dir="auto">{post.content.replace(/\{[^{}]*\}/g, '').trim()}</span>
          <ArrowUpRight size={17} aria-hidden />
        </Link>
      ))}
    </div>
  );
};

export const CreatorPreview = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  return (
    <div className="discover-preview">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('discover.preview')}
        <ChevronDown size={15} aria-hidden />
      </button>
      {open && <Preview address={address} />}
    </div>
  );
};
