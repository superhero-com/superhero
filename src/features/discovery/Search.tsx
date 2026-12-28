import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import FeedRailSearch from '@/components/layout/FeedRailSearch';
import { DiscoveryNav, Story } from './Story';

const Search = () => {
  const { t } = useTranslation('discovery');
  return (
    <div className="story-page search-hub">
      <DiscoveryNav />
      <Story section={t('trends')} title={t('find')} intro={t('searchIntro')} />
      <FeedRailSearch expanded />
      <div className="story-actions">
        <Link to="/trends/tokens">
          {t('trends')}
          <ArrowUpRight />
        </Link>
        <Link to="/faq">
          {t('faq')}
          <ArrowUpRight />
        </Link>
      </div>
    </div>
  );
};

export default Search;
