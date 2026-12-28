import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Tag } from '@/components/layout/app-header/InkIcons';
import ae from '@/svg/aeternity-mark.svg';
import './CoinBasics.css';

export const CoinBasics = () => {
  const { t } = useTranslation('common', { keyPrefix: 'welcome' });
  return (
    <div className="coin-basics">
      <Link to="/get-ae">
        <img src={ae} alt="" />
        <span>
          <strong>{t('coin')}</strong>
          {t('coinHint')}
        </span>
      </Link>
      <Link to="/trends/tokens">
        <Tag size={25} aria-hidden="true" />
        <span>
          <strong>{t('token')}</strong>
          {t('tokenHint')}
        </span>
      </Link>
    </div>
  );
};
