import { useTranslation } from 'react-i18next';
import { canAskForAnalyticsConsent, useAnalyticsConsent } from '@/lib/journey';
import AeButton from '../AeButton';

const CookiesDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('common');
  const [, setConsent] = useAnalyticsConsent();
  const canAsk = canAskForAnalyticsConsent();
  const choose = (answer: 'granted' | 'denied') => {
    setConsent(answer);
    onClose();
  };

  return (
    <div className="p-2">
      <h3 className="text-xl font-bold text-white mb-3">
        {t(canAsk ? 'analyticsConsent.title' : 'views.privacy.title')}
      </h3>
      {canAsk ? (
        <>
          <p className="text-white/80 mb-4 leading-relaxed">{t('analyticsConsent.description')}</p>
          <div className="flex gap-2">
            <AeButton variant="secondary" onClick={() => choose('denied')}>{t('analyticsConsent.decline')}</AeButton>
            <AeButton variant="secondary" onClick={() => choose('granted')}>{t('analyticsConsent.allow')}</AeButton>
          </div>
        </>
      ) : (
        <>
          <p className="text-white/80 mb-4 leading-relaxed">{t('views.privacy.appendixP1')}</p>
          <AeButton onClick={onClose}>{t('buttons.close')}</AeButton>
        </>
      )}
    </div>
  );
};

export default CookiesDialog;
