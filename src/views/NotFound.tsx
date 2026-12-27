import { Head } from '@/seo/Head';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Story } from '@/features/discovery/Story';

const NotFound = () => {
  const { t } = useTranslation('discovery');
  const { t: common } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <div className="story-page story-lost">
      <Head title={common('common.views.notFound.pageTitle')} description={common('common.views.notFound.pageDescription')} canonicalPath={location.pathname} />
      <Story section={t('lost')} title="404" intro={t('lostBody')}>
        <div className="story-actions">
          <Link to="/search" className="story-go">
            {t('find')}
            <ArrowRight />
          </Link>
          <Link to="/">{t('join')}</Link>
          {location.key !== 'default' && (
          <button type="button" onClick={() => navigate(-1)}>
            <ArrowLeft />
            {t('back')}
          </button>
          )}
        </div>
      </Story>
    </div>
  );
};

export default NotFound;
