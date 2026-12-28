import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { canAskForAnalyticsConsent, useAnalyticsConsent } from '@/lib/journey';

const choiceClass = 'min-h-11 flex-1 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-[var(--neon-teal)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#12121a]';

/**
 * Asks once whether usage statistics may be recorded. Nothing is recorded before "Allow".
 *
 * Not a blocking modal: the page stays usable and the question waits. "Allow" and "No thanks"
 * carry the same weight, and either answer is kept so the question is not asked again. Where
 * nothing would be recorded anyway (Do Not Track, Global Privacy Control, analytics off in
 * this build) the question is not asked.
 */
const AnalyticsConsentBanner = ({ canAsk = canAskForAnalyticsConsent }: {
  /** Injected in tests. */
  canAsk?: () => boolean;
}) => {
  const { t } = useTranslation('common');
  const { pathname } = useLocation();
  const [consent, setConsent] = useAnalyticsConsent();
  // Read once per mount: the browser signals it depends on don't change while the page is open.
  const [askable] = useState(canAsk);
  const titleId = useId();
  const descriptionId = useId();

  // The chat composer owns the bottom of the screen; ask on the next page instead.
  const isChatRoute = pathname === '/chat' || pathname.startsWith('/chat/');
  if (!askable || consent !== 'unset' || isChatRoute) return null;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className={cn(
        // Below lg the mobile footer bar is shown: sit above it. From lg the fixed 16rem sidebar
        // is shown: sit beside it, never over its account controls.
        'analytics-consent fixed z-[1500] left-3 right-3 sm:left-6 sm:right-auto sm:w-[400px] lg:left-[calc(16rem+24px)]',
        'bottom-[calc(var(--mobile-footer-actual-height,calc(var(--mobile-footer-height)+env(safe-area-inset-bottom)))+12px)] lg:bottom-6',
        // Keep the first post readable while a visitor considers both options.
        pathname === '/' && 'lg:left-auto lg:right-4 lg:bottom-24 lg:w-[300px] xl:w-[360px]',
        'rounded-2xl border border-white/15 bg-[#12121a] p-5 text-white shadow-[0_16px_48px_rgba(0,0,0,0.6)]',
      )}
      data-testid="analytics-consent"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5" aria-hidden="true">
          <BarChart3 className="h-4 w-4 text-[var(--neon-teal)]" />
        </div>
        <div className="min-w-0">
          <h2 id={titleId} className="m-0 text-base font-semibold text-white">
            {t('analyticsConsent.title')}
          </h2>
          <p id={descriptionId} className="mt-1 mb-0 text-sm leading-relaxed text-white/70">
            {t('analyticsConsent.description')}
            {' '}
            <Link
              to="/privacy"
              className="text-[var(--neon-teal)] underline underline-offset-2 hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--neon-teal)] rounded-sm"
            >
              {t('analyticsConsent.learnMore')}
            </Link>
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        {/* Same size and style for both answers: saying no is as easy as saying yes. */}
        <Button
          type="button"
          variant="ghost"
          onClick={() => setConsent('denied')}
          className={choiceClass}
        >
          {t('analyticsConsent.decline')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setConsent('granted')}
          className={choiceClass}
        >
          {t('analyticsConsent.allow')}
        </Button>
      </div>
    </section>
  );
};

export default AnalyticsConsentBanner;
