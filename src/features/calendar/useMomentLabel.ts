import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/** Words a moment in the user's language and time zone. */
export function useMomentLabel() {
  const { i18n } = useTranslation();
  const { language } = i18n;
  return useCallback((at: number, options: Intl.DateTimeFormatOptions = {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  }) => new Intl.DateTimeFormat(language, options).format(at), [language]);
}

/** The day the calendar passed on when it opened another page to write something. */
export const plannedDay = () => new URLSearchParams(window.location.search).get('schedule') ?? undefined;
