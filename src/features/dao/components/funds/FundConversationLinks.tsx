import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Bubble, Feed } from '@/components/layout/app-header/InkIcons';

export const FundConversationLinks = ({ tag }: { tag: string }) => {
  const { t } = useTranslation('common');
  if (!tag) return null;

  const path = `/trends/tokens/${encodeURIComponent(tag)}`;
  const posts = t('trending:tokenSale.tabPosts');
  return (
    <div className="fund-talk">
      <Link to={path} aria-label={`${posts} · #${tag}`}>
        <Feed size={16} aria-hidden />
        {posts}
      </Link>
      <Link to={`${path}?tab=chat`} aria-label={t('community.room', { tag })}>
        <Bubble size={17} aria-hidden />
        {t('community.chat')}
      </Link>
    </div>
  );
};
