import { Check, ChevronRight, Share2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { Bank, People } from '@/components/layout/app-header/InkIcons';
import { FollowCommunity } from '@/features/welcome/FollowCommunity';
import { Save } from '@/features/manifesto/Saved';
import TokenExploreLink from '../TokenExploreLink';
import { holderCount, formatAmount, treasuryBalance } from '../TokenRanking/ranking';
import { communityIdentity } from './identity';

interface Props {
  tag: string;
  token: Partial<TokenDto>;
  owned: boolean;
  locked: boolean;
  onShare: () => void;
  onHolders: () => void;
  onTreasury?: () => void;
}

export const CommunityCover = ({
  tag, token, owned, locked, onShare, onHolders, onTreasury,
}: Props) => {
  const { t } = useTranslation('common');
  const { t: trend } = useTranslation('trending');
  const { art, topic } = communityIdentity(tag);
  const treasury = treasuryBalance(token);
  const holders = formatAmount(holderCount(token));
  const description = token.metaInfo?.description;
  let title = '';
  if (tag.length > 7) title = 'medium';
  if (tag.length > 12) title = 'long';
  return (
    <header className={`community-cover is-${art}`}>
      <img src={`/manifesto/${art}.webp`} fetchPriority="high" alt="" />
      <div className="community-toolbar">
        <TokenExploreLink />
        {token.sale_address && <Save kind="trends" id={token.name || token.address || tag} label={`#${tag}`} />}
        <button type="button" onClick={onShare} aria-label={trend('overview.shareToken', { name: tag })}>
          <Share2 size={17} aria-hidden="true" />
          <span>{trend('overview.share')}</span>
        </button>
      </div>
      <div className="community-intro">
        <h1 className={title} dir="auto">{`#${tag}`}</h1>
        <p dir="auto">{typeof description === 'string' && description.trim() ? description.trim() : t(`community.${topic}.line`)}</p>
        <div className="community-members">
          <FollowCommunity name={tag} />
          <button
            type="button"
            onClick={onHolders}
            disabled={locked}
            title={locked ? trend('tokenSale.createTokenToUnlock') : undefined}
            aria-label={token.sale_address ? `${trend('tokenSale.tabHolders')} (${holders})` : trend('tokenSale.tabHolders')}
          >
            <People size={18} aria-hidden="true" />
            <bdi>{holders}</bdi>
            {t('community.holders', { count: token.holders_count ?? 0 })}
            <ChevronRight size={14} aria-hidden="true" />
          </button>
          {onTreasury && treasury && token.sale_address && (
            <button type="button" onClick={onTreasury} aria-label={`${t('community.fund')} ${formatAmount(treasury)} AE`}>
              <Bank size={16} aria-hidden="true" />
              <bdi dir="ltr">
                {formatAmount(treasury, true)}
                {' '}
                AE
              </bdi>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
          {owned && (
          <span>
            <Check size={15} aria-hidden="true" />
            {trend('overview.owned')}
          </span>
          )}
        </div>
      </div>
    </header>
  );
};
