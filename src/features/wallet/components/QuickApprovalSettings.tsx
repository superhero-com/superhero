import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Zap } from 'lucide-react';
import { parseQuickLimit, useQuickApproval } from '../quick-approval';
import { QUICK_MINUTES } from '../quick-budget';
import '@/features/manifesto/ink.css';
import './QuickApprovalSettings.css';

interface Props {
  address: string;
  onboarding?: boolean;
}

/** Save independently of the content settings draft. Only the signer grants access. */
export const QuickApprovalSettings = ({ address, onboarding }: Props) => {
  const { t, i18n } = useTranslation('common', { keyPrefix: 'quickApprovals' });
  const id = useId();
  const {
    enabled, limit, remaining, expiresAt, save, stop,
  } = useQuickApproval(address);
  // Keep partial decimals and trailing zeroes intact as the user types.
  const [draft, setDraft] = useState<string | null>(null);
  const saved = parseQuickLimit(limit);
  const typed = draft === null ? saved : parseQuickLimit(draft);
  const invalid = typed === null;
  const active = remaining !== null && expiresAt !== null;

  const changeAmount = (input: string) => {
    const value = input.replace(/[,٫]/, '.').replace(/[٠-٩]/g, (digit) => (
      String(digit.charCodeAt(0) - '٠'.charCodeAt(0))
    ));
    setDraft(value);
    const amount = parseQuickLimit(value);
    if (amount === null) {
      if (active) stop();
    } else if (amount !== saved) {
      save(true, value);
    }
  };

  return (
    <section className="quick-approvals" lang={i18n.language} dir={i18n.dir()} aria-labelledby={id}>
      <div className="quick-approvals__card sh-ink">
        <button
          type="button"
          className="quick-approvals__toggle"
          role="switch"
          aria-checked={enabled}
          aria-describedby={`${id}-about ${id}-cap`}
          onClick={() => {
            setDraft(null);
            save(!enabled, limit);
          }}
        >
          <Zap size={21} fill="currentColor" aria-hidden="true" />
          <span className="ink-title" id={id}>{t('title')}</span>
          <span aria-hidden="true" />
        </button>
        {active && (
          <div className="quick-approvals__active">
            <span role="status">
              {t('remaining', {
                amount: remaining,
                time: new Date(expiresAt).toLocaleTimeString(i18n.language, { timeStyle: 'short' }),
              })}
            </span>
            <button type="button" onClick={stop}>{t('stop')}</button>
          </div>
        )}
        <p id={`${id}-about`}>{t('about', { minutes: QUICK_MINUTES })}</p>
        {enabled && (
          <label className="quick-approvals__amount" htmlFor={`${id}-amount`}>
            {t('label')}
            <span dir="ltr">
              <input
                id={`${id}-amount`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={draft !== null && (invalid || typed === saved) ? draft : limit}
                aria-invalid={invalid}
                aria-describedby={invalid ? `${id}-error` : `${id}-cap`}
                onChange={(event) => changeAmount(event.target.value)}
                onBlur={() => { if (!invalid) setDraft(null); }}
                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              />
              <span aria-hidden="true">AE</span>
            </span>
          </label>
        )}
        {enabled && invalid && (
          <p role="alert" id={`${id}-error`}>{t('invalid', { limit })}</p>
        )}
        <p id={`${id}-cap`}>{t('cap', { limit })}</p>
        {(enabled || onboarding) && (
          <p className="quick-approvals__hint">{t(onboarding ? 'onboarding' : 'settings')}</p>
        )}
      </div>
    </section>
  );
};
