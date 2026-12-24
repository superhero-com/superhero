import { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import {
  changeLanguage, initialLanguage, isStarting, startupSwitch, SUPPORTED_LANGUAGES,
  toSupportedLanguage, type LanguageCode,
} from '@/i18n';
// Side-effect import: that module's `languageChanged` listener resets the post
// language preference, but the module lives in the lazily loaded feed chunks
// (see routes.tsx). This switcher is always mounted and is the one place a user
// changes language, so loading the module here guarantees the listener exists
// before the first change — otherwise a round trip made on a non-feed page
// (en → ar → en) resurrects a stale "All languages" choice on the next feed visit.
import '@/hooks/usePostLanguageFilter';

type LanguageSwitcherProps = {
  // `bar` is the roomy sidebar form (flag + name); `compact` is the tight
  // mobile-header form (flag only; native names remain in the dropdown).
  variant?: 'bar' | 'compact';
  side?: 'top' | 'bottom';
  align?: 'start' | 'center' | 'end';
  className?: string;
};

const FAILURE_SHOWN_MS = 8000;

const LanguageSwitcher = ({
  variant = 'bar',
  side = 'bottom',
  align = 'start',
  className = '',
}: LanguageSwitcherProps) => {
  const { t, i18n } = useTranslation('common');
  const compact = variant === 'compact';
  const [picked, setPicked] = useState<LanguageCode | null>(null);
  const [failed, setFailed] = useState(false);
  const [mountedAtStartup] = useState(isStarting);
  // While it still loads, for the same reason as a pick below.
  const pageLanguage = isStarting()
    ? initialLanguage : toSupportedLanguage(i18n.resolvedLanguage || i18n.language);
  const current = picked ?? pageLanguage;
  const active = SUPPORTED_LANGUAGES.find((l) => l.code === current)
    ?? SUPPORTED_LANGUAGES.find((l) => l.code === 'en');

  // Shown while its copy still loads. The list ignores a pick of the value it already has, so
  // the old language would otherwise not be there to pick again to cancel the switch.
  const pick = async (language: LanguageCode) => {
    setPicked(language);
    setFailed(false);
    const switched = await changeLanguage(language);
    setPicked((latest) => (latest === language ? null : latest));
    if (!switched) setFailed(true);
  };

  useEffect(() => {
    if (mountedAtStartup) {
      startupSwitch.then((switched) => { if (!switched) setFailed(true); });
    }
  }, [mountedAtStartup]);

  // The message covers what is below the switcher, so it doesn't stay.
  useEffect(() => {
    if (!failed) return undefined;
    const timer = setTimeout(() => setFailed(false), FAILURE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [failed]);

  return (
    <div className={`relative ${compact ? 'shrink-0' : ''}`}>
      <Select
        dir={i18n.dir()}
        value={current}
        onValueChange={(v) => pick(v as LanguageCode)}
      >
        <SelectTrigger
          aria-label={`${t('aria.language')}: ${active?.label}`}
          // The compact form is flat: no chip, no border. The box around a lone
          // flag read as heavier than the icon buttons next to it in the mobile
          // bar. The 44px hit area is kept — only the visible box is dropped, so
          // it looks slimmer without becoming harder to tap.
          className={`${compact
            ? 'h-11 w-auto shrink-0 justify-center gap-1 px-1 border-0 bg-transparent hover:bg-white/[0.06]'
            : 'h-auto min-h-[44px] w-full justify-between gap-2 px-3 py-2 text-sm bg-white/[0.02] border border-white/[0.06] hover:bg-white/[0.05]'} rounded-lg text-[var(--light-font-color)] [&>span]:!inline-flex ${className}`}
        >
          <span className="inline-flex items-center gap-2">
            {!compact && <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />}
            <span className="text-base leading-none" aria-hidden="true">{active?.flag}</span>
            {!compact && <span lang={current} dir="auto">{active?.label}</span>}
          </span>
        </SelectTrigger>
        <SelectContent
          side={side}
          align={align}
          className="bg-gray-900 border border-white/10 text-white z-[1200]"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <SelectItem key={l.code} value={l.code} textValue={l.label} className="min-h-11">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block w-[1.4em] text-center shrink-0 leading-none">{l.flag}</span>
                <span lang={l.code} dir="auto">{l.label}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {failed && (
        <p
          role="alert"
          className="absolute start-0 top-full z-[1200] m-0 mt-1 w-max max-w-[224px] rounded-lg border border-white/10 bg-gray-900 px-3 py-2 text-sm text-white"
        >
          {t('messages.languageLoadFailed')}
        </p>
      )}
    </div>
  );
};

export default LanguageSwitcher;
