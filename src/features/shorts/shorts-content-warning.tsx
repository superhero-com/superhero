import { Link } from 'react-router-dom';
import { EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

type Props = { warning: 'feed-excluded' | 'unreviewed'; posterUrl: string; onReveal: () => void };
export const ShortsContentWarning = ({ warning, posterUrl, onReveal }: Props) => {
  const { t } = useTranslation('shorts');
  return (
    <div className="sv-content-warning">
      <img className="sv-warning-poster" src={posterUrl} alt="" aria-hidden="true" />
      <div className="sv-warning-content">
        <span className="sv-warning-icon"><EyeOff size={27} aria-hidden="true" /></span>
        <span className="sv-warning-kicker">{t('warning.kicker')}</span>
        <h2>{t(warning === 'feed-excluded' ? 'warning.excludedTitle' : 'warning.reviewTitle')}</h2>
        <p>{t(warning === 'feed-excluded' ? 'warning.excludedText' : 'warning.reviewText')}</p>
        <button type="button" className="sv-warning-reveal" onClick={onReveal}>{t('warning.view')}</button>
        <Link to="/shorts">{t('common.backToShorts')}</Link>
        <small>{t('warning.note')}</small>
      </div>
    </div>
  );
};
