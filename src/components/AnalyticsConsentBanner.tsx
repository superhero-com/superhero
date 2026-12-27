import { useId } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { canAskForAnalyticsConsent, useAnalyticsConsent } from '@/lib/journey';
import { CONSENT_PREVIEW, type AnalyticsConsent, type AnalyticsConsentState } from '@/lib/journey/consent';
import './AnalyticsConsentBanner.css';

type PromptProps = {
  descriptionId?: string;
  answer?: AnalyticsConsentState;
  choose: (answer: AnalyticsConsent) => void;
};

export const AnalyticsChoices = ({ descriptionId, answer, choose }: PromptProps) => {
  const { t } = useTranslation('common');
  return (
    <div className="usage-choices">
      <p id={descriptionId}>{t('analyticsConsent.description')}</p>
      <div className="usage-privacy">
        <a href="/privacy" target="_blank" rel="noopener noreferrer">
          <ShieldCheck size={15} aria-hidden />
          {t('analyticsConsent.learnMore')}
        </a>
        {CONSENT_PREVIEW && <small>{t('analyticsConsent.preview')}</small>}
      </div>
      <div className="usage-actions">
        <button type="button" aria-pressed={answer && answer === 'denied'} onClick={() => choose('denied')}>
          {t('analyticsConsent.decline')}
        </button>
        <button type="button" aria-pressed={answer && answer === 'granted'} onClick={() => choose('granted')}>
          {t('analyticsConsent.allow')}
        </button>
      </div>
    </div>
  );
};

type Eligibility = { canAsk?: () => boolean };

const statuses = {
  unset: 'analyticsConsent.pending',
  granted: 'analyticsConsent.active',
  denied: 'analyticsConsent.inactive',
} as const;

// The choice takes effect immediately, independently of the local feed settings draft.
export const AnalyticsConsentSettings = ({ canAsk = canAskForAnalyticsConsent }: Eligibility) => {
  const { t } = useTranslation('common');
  const [consent, setConsent] = useAnalyticsConsent();
  if (!canAsk()) return null;
  return (
    <details className="usage-settings">
      <summary className="content-prefs__row">
        <ShieldCheck size={19} aria-hidden />
        <span>{t('analyticsConsent.setting')}</span>
        <span aria-live="polite">{t(statuses[consent])}</span>
        <ChevronDown size={18} aria-hidden />
      </summary>
      <AnalyticsChoices choose={setConsent} answer={consent} />
    </details>
  );
};

const AnalyticsConsentBanner = ({ canAsk = canAskForAnalyticsConsent }: Eligibility) => {
  const { t, i18n } = useTranslation('common');
  const { pathname } = useLocation();
  const [consent, setConsent] = useAnalyticsConsent();
  const titleId = useId();
  const descriptionId = useId();

  // Ask in the Chat lobby, never over a message thread or the policy itself.
  if (consent !== 'unset' || !canAsk() || /^\/chat\/.+/.test(pathname)
    || /^\/privacy\/?$/.test(pathname)) return null;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="usage-prompt sh-ink"
      dir={i18n.dir()}
      lang={i18n.language}
      data-testid="analytics-consent"
    >
      <header>
        <img src="/manifesto/start/space.webp" alt="" />
        <span>{t('analyticsConsent.setting')}</span>
        <h2 className="ink-title" id={titleId}>{t('analyticsConsent.title')}</h2>
      </header>
      <AnalyticsChoices descriptionId={descriptionId} choose={setConsent} />
    </section>
  );
};

export default AnalyticsConsentBanner;
