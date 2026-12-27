import {
  type ReactNode, useMemo, useRef, useState,
} from 'react';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Shuffle,
} from 'lucide-react';
import {
  Bank, Bubble, Feed, People, Tag,
} from '@/components/layout/app-header/InkIcons';
import { FollowCommunity } from '@/features/welcome/FollowCommunity';
import { interestsAtom, topicName } from '@/features/welcome/visit';
import { mentionsSexualViolence } from '@/features/social/preview-warning';
import { postDetailPath } from '@/features/notifications/notificationNavigation';
import type { TrendPostItem, TrendTokenItem } from '../trending/api/trendsSearch';
import {
  formatAmount, holderCount, treasuryBalance,
} from '../trending/components/TokenRanking/ranking';
import { LeaderPreview } from './CommunityLeaderboard';

const artwork: Record<string, string> = {
  MUSIC: 'music',
  ART: 'start/art',
  OPENCLAW: 'openclaw',
  SPACE: 'start/space',
  TECH: 'start/tech',
  AI: 'start/tech',
  GROWAE: 'garden',
  'SUPERHERO-COM': 'cover',
  'WORD-CRAFT': 'writer',
  BLOCKCHAIN: 'city',
  GAMING: 'start/night',
};
const covers = ['trends', 'skyline', 'hashtag', 'launch', 'city', 'signal'];
const pathOf = (token: TrendTokenItem) => `/trends/tokens/${encodeURIComponent(token.name)}`;

type Pick = { type: 'community' | 'fund'; token: TrendTokenItem; art: string }
  | { type: 'discussion'; post: TrendPostItem; art: string };

function picksFor(tokens: TrendTokenItem[], posts: TrendPostItem[], interests: string[]) {
  const picks: Pick[] = [];
  const first = tokens.find((token) => interests.includes(topicName(token.name)))
    ?? tokens.find((token) => token.name === 'MUSIC') ?? tokens[0];
  const ordered = first ? [first, ...tokens.filter((token) => token !== first)] : [];
  ordered.forEach((token, i) => {
    const art = Object.hasOwn(artwork, token.name)
      ? artwork[token.name] : covers[i % covers.length];
    picks.push({ type: 'community', token, art });
  });
  // Put conversations and projects among the hashtags, even in small collections.
  const funds = tokens.filter((token) => token.sale_address && treasuryBalance(token)?.gt(0))
    .sort((a, b) => Number(b.dao_balance) - Number(a.dao_balance)).slice(0, 3);
  const discussions = posts.filter((post) => post.id && post.total_comments > 0 && post.content
    && !mentionsSexualViolence(post.content))
    .sort((a, b) => b.total_comments - a.total_comments).slice(0, 3);
  funds.forEach((token, index) => {
    picks.splice(2 + index * 3, 0, { type: 'fund', token, art: 'treasury' });
  });
  discussions.forEach((post, index) => {
    picks.splice(3 + index * 4, 0, { type: 'discussion', post, art: 'chat' });
  });
  return picks;
}

type SpotlightProps = { tokens: TrendTokenItem[]; posts: TrendPostItem[] };

const pickKey = (pick: Pick) => (pick.type === 'discussion'
  ? `post:${pick.post.id}` : `${pick.type}:${pick.token.name}`);

const Spotlight = ({ tokens, posts }: SpotlightProps) => {
  const { t } = useTranslation('common');
  const interests = useAtomValue(interestsAtom);
  // Following the current pick must not reorder the deck underneath the reader.
  const initialInterests = useRef(interests);
  const picks = useMemo(() => picksFor(tokens, posts, initialInterests.current), [tokens, posts]);
  // Preserve the active pick as delayed post results fill in the deck.
  const [selected, setSelected] = useState('');
  const index = Math.max(0, picks.findIndex((pick) => pickKey(pick) === selected));
  const current = picks[index];
  if (!current) return null;
  const { type, art } = current;
  const token = type !== 'discussion' ? current.token : undefined;
  const post = type === 'discussion' ? current.post : undefined;
  const title = token ? `#${token.name}` : t('discover.talk');
  const description = () => {
    if (post) return post.content.replace(/\{[^{}]*\}/g, '').trim();
    if (!token) return '';
    if (type === 'fund') return t('discover.fundCopy', { amount: formatAmount(treasuryBalance(token)) });
    if (token.name === 'MUSIC') return t('discover.music');
    if (token.name === 'OPENCLAW') return t('discover.openclaw');
    const balance = treasuryBalance(token);
    if (balance?.gt(0) && holderCount(token)?.gt(0)) {
      return t('discover.facts', {
        count: token.holders_count,
        holders: formatAmount(holderCount(token)),
        amount: formatAmount(balance),
      });
    }
    return t('community.description', { tag: token.name });
  };
  const destination = () => {
    if (post) return postDetailPath(post.slug || post.id);
    if (!token) return '/trends/tokens';
    if (type === 'fund') return `/trends/dao/${encodeURIComponent(token.sale_address)}`;
    return pathOf(token);
  };
  const move = (step: number) => {
    setSelected(pickKey(picks[(index + step + picks.length) % picks.length]));
  };
  const surprise = () => {
    const alternatives = picks.filter((pick) => pick !== current);
    // Give each kind of discovery an equal chance, even with many more hashtags.
    const kinds = [...new Set(alternatives.map((pick) => pick.type))];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    const choices = alternatives.filter((pick) => pick.type === kind);
    setSelected(pickKey(choices[Math.floor(Math.random() * choices.length)]));
  };
  const Icon = { fund: Bank, discussion: Bubble, community: Feed }[type];
  return (
    <section className="discover-spot" aria-label={t('discover.spotlight')}>
      <img key={art} alt="" src={`/manifesto/${art}.webp`} fetchPriority="high" />
      <div className="discover-pick" aria-live="polite" aria-atomic>
        <span className="discover-kicker">
          <Icon size={16} aria-hidden />
          {t(`discover.${type}`)}
        </span>
        <h2 className={title.length > 12 ? 'long' : ''}><bdi>{title}</bdi></h2>
        <p dir={post ? 'auto' : undefined}>{description()}</p>
        <div className="discover-actions">
          <Link to={destination()}>
            {t(`discover.open.${type}`)}
            <ArrowUpRight size={17} aria-hidden />
          </Link>
          {token && <FollowCommunity name={token.name} />}
        </div>
      </div>
      {picks.length > 1 && (
        <div className="discover-controls">
          <button type="button" aria-label={t('discover.previous')} onClick={() => move(-1)}>
            <ChevronLeft size={18} aria-hidden />
          </button>
          <button
            type="button"
            onClick={surprise}
          >
            <Shuffle size={16} aria-hidden />
            {t('discover.shuffle')}
          </button>
          <button type="button" aria-label={t('discover.next')} onClick={() => move(1)}>
            <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
};

type HighlightsProps = SpotlightProps & {
  collectionPicker: ReactNode;
  loading: boolean;
  status: ReactNode;
  onBrowse: () => void;
};

export const Highlights = ({
  tokens, posts, collectionPicker, loading, status, onBrowse,
}: HighlightsProps) => {
  const { t } = useTranslation('common');
  const interests = useAtomValue(interestsAtom);
  const visible = useMemo(() => tokens.filter((token) => token.name && !token.unlisted), [tokens]);
  return (
    <>
      {loading && <div className="discover-spot discover-pending" role="status">{status}</div>}
      {visible.length > 0 && (
        <Spotlight key={visible[0].sale_address} tokens={visible} posts={posts} />
      )}
      <div className="discover-columns">
        <section className="discover-panel discover-trends">
          <header>
            <h2>
              <Tag size={22} aria-hidden />
              {t('discover.trending')}
            </h2>
            {collectionPicker}
          </header>
          {!visible.length && !loading && status}
          <ol>
            {visible.slice(0, 4).map((token, index) => (
              <li key={token.sale_address || token.name}>
                <Link to={pathOf(token)}>
                  <span className="discover-position">{index + 1}</span>
                  <strong>
                    <bdi>
                      #
                      {token.name}
                    </bdi>
                  </strong>
                  <span className="discover-holders">
                    <People size={15} aria-hidden />
                    {formatAmount(holderCount(token), true)}
                    <span className="sr-only">{t('community.holders', { count: token.holders_count })}</span>
                  </span>
                </Link>
                <FollowCommunity compact name={token.name} />
              </li>
            ))}
          </ol>
          <button type="button" className="discover-more" onClick={onBrowse}>
            {t('discover.allCommunities')}
            <ArrowRight aria-hidden size={16} />
          </button>
        </section>
        <LeaderPreview />
      </div>
      {interests.length > 0 && (
        <section className="discover-following">
          <h2>{t('discover.following')}</h2>
          {interests.map((tag) => (
            <Link key={tag} to={`/trends/tokens/${encodeURIComponent(tag)}`}>
              #
              {tag}
            </Link>
          ))}
        </section>
      )}
    </>
  );
};
