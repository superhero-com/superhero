import type { TokenDto } from '@/api/generated/models/TokenDto';
import TokenTopicFeed from '@/features/social/components/TokenTopicFeed';
import TokenTopicComposer from '@/features/social/components/TokenTopicComposer';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import { Feed } from '@/components/layout/app-header/InkIcons';
import { communityIdentity } from '../community/identity';

type TokenFeedTabProps = {
  token: TokenDto;
  showComposer: boolean;
  proposal: boolean;
  setShowComposer: (next: boolean) => void;
  holdersOnly: boolean;
  setHoldersOnly: (next: boolean) => void;
};

export const TokenFeedTab = ({
  token, proposal, showComposer, setShowComposer, holdersOnly, setHoldersOnly,
}: TokenFeedTabProps) => {
  const { t } = useTranslation('trending');
  const { t: social } = useTranslation('social');
  const { t: common } = useTranslation('common');
  const name = token.name || token.symbol || '';
  const { topic } = communityIdentity(name);
  const Icon = showComposer ? X : Plus;

  return (
    <div className="community-posts">
      <div className="community-compose">
        <div>
          <Feed size={21} aria-hidden="true" />
          <span>{proposal ? common('community.question') : common(`community.${topic}.prompt`, { tag: name })}</span>
        </div>
        <button
          type="button"
          className="community-action"
          aria-expanded={showComposer}
          onClick={() => setShowComposer(!showComposer)}
        >
          <Icon size={16} strokeWidth={3} aria-hidden="true" />
          {social(showComposer ? 'home.closeEditor' : 'home.newPost')}
        </button>
      </div>
      {showComposer && (
        <TokenTopicComposer tokenName={name} onSuccess={() => setShowComposer(false)} />
      )}
      {token.sale_address && (
        <div className="community-filters">
          <button type="button" onClick={() => setHoldersOnly(false)} aria-pressed={!holdersOnly}>
            {t('feedTab.allPosts')}
          </button>
          <button type="button" onClick={() => setHoldersOnly(true)} aria-pressed={holdersOnly}>
            {t('feedTab.holdersOnly')}
          </button>
        </div>
      )}
      <TokenTopicFeed
        topicName={`#${name.toLowerCase()}`}
        displayTokenName={name}
        showEmptyMessage
        tokenSaleAddress={token.sale_address || token.address}
        tokenDecimals={Number(token.decimals ?? 18)}
        tokenSymbol={token.symbol || name}
        holdersOnly={!!token.sale_address && holdersOnly}
        onShowAllPosts={() => setHoldersOnly(false)}
      />
    </div>
  );
};
