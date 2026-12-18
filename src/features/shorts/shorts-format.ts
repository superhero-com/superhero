import i18n from '@/i18n';

// These read the app language when called, so a component using them needs
// useTranslation to render again after a language change.
export const formatNumber = (value: number | bigint, options?: Intl.NumberFormatOptions) => (
  new Intl.NumberFormat(i18n.language, options).format(value)
);
export const formatDecimal = (value: number) => formatNumber(value, { maximumFractionDigits: 1 });
export const formatCompact = (value: number | bigint, maximumFractionDigits = 1) => (
  formatNumber(value, { notation: 'compact', maximumFractionDigits })
);
export const formatDate = (at: number) => (
  new Date(at).toLocaleDateString(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
);
export const formatDuration = (seconds: number) => {
  if (seconds < 60) return i18n.t('shorts:units.seconds', { value: formatDecimal(seconds) });
  if (seconds < 3600) return i18n.t('shorts:units.minutes', { value: formatDecimal(seconds / 60) });
  return i18n.t('shorts:units.hours', { value: formatDecimal(seconds / 3600) });
};

const AGES = [[31536000, 'year'], [2592000, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute']] as const;
export const formatTimeAgo = (at: number) => {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const age = AGES.find(([length]) => seconds >= length);
  if (!age) return new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' }).format(0, 'second');
  // Not "yesterday": this measures elapsed time, and 47 hours can cross two midnights.
  return new Intl.RelativeTimeFormat(i18n.language).format(-Math.floor(seconds / age[0]), age[1]);
};

/** The API owns the topic list, so one it adds shows under its own name until translated. */
export const topicLabel = (topic: string) => i18n.t(`shorts:topics.${topic}`, { defaultValue: topic });
export const languageLabel = (code?: string) => (
  code ? i18n.t(`shorts:languages.${code}`, { defaultValue: code }) : i18n.t('shorts:video.languageUnspecified')
);
