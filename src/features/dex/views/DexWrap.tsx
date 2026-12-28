import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { WrapUnwrapWidget } from '../WrapUnwrapWidget';
import RecentActivity from '../../../components/dex/supporting/RecentActivity';
import { ExchangeGuide, ExchangeIntro } from '../ExchangeIntro';

const DexWrap = () => {
  const { t } = useTranslation('dex');
  return (
    <div className="exchange">
      <ExchangeIntro wrap />
      <div className="exchange-grid">
        <WrapUnwrapWidget />
        <ExchangeGuide wrap />
      </div>
      <details className="exchange-history">
        <summary>
          {t('lab.history')}
          <ChevronDown size={18} aria-hidden />
        </summary>
        <RecentActivity />
      </details>
    </div>
  );
};

export default DexWrap;
