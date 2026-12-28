import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Tag } from '@/components/layout/app-header/InkIcons';
import { interestsAtom } from './visit';
import './my-communities.css';

type Props = { rail?: boolean; active?: boolean; onFilter?: () => void };

export const MyCommunities = ({ rail, active, onFilter }: Props) => {
  const { t } = useTranslation('common');
  const tags = useAtomValue(interestsAtom);
  if (!tags.length) return null;
  const label = t('personal.communities');
  const title = (
    <>
      <Tag size={16} aria-hidden />
      {label}
    </>
  );
  return (
    <section className={rail ? 'my-communities rail-card' : 'my-communities'} aria-label={label}>
      {onFilter ? (
        <button className="my-filter" type="button" aria-pressed={active} onClick={onFilter}>
          {title}
        </button>
      ) : (
        <Link className="my-filter" to="/?sortBy=interests" title={t('welcome.showFeed')}>
          {title}
        </Link>
      )}
      <div className="my-tags">
        {tags.map((tag) => (
          <Link key={tag} to={`/trends/tokens/${encodeURIComponent(tag)}`}>
            <bdi>
              #
              {tag}
            </bdi>
          </Link>
        ))}
      </div>
      <Link className="my-edit" state={{ managing: true }} to="/welcome?topics=1">{t('personal.manage')}</Link>
    </section>
  );
};
