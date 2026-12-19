import i18n from '@/i18n';
import { formatNumber } from './shorts-format';

type ShortsCopy = {
  key: string;
  values?: Record<string, string | number | ShortsText>;
  /** What the API said. It only writes English, so other languages show `key`. */
  english?: string;
};
/** Stored text is a key and its values: it follows a language change and compares equal after one. */
export type ShortsText = string | ShortsCopy;

export function showText(text: ShortsText = ''): string {
  if (typeof text === 'string') return text;
  if (text.english && i18n.language === 'en') return text.english;
  const values = Object.entries(text.values ?? {}).map(([name, value]) => [
    name, typeof value === 'number' ? formatNumber(value, { maximumFractionDigits: 2 }) : showText(value),
  ]);
  return String(i18n.t(text.key, { ns: 'shorts', ...Object.fromEntries(values) }));
}

/** Its message is for logs. Keep `text` where the error stays on screen. */
export class ShortsError extends Error {
  readonly text: ShortsText;

  constructor(key: string, values?: ShortsCopy['values'], english?: string) {
    const text = { key, values, english };
    super(showText(text));
    this.text = text;
  }
}

// The API identifies its errors by status and English text only.
const API_MESSAGES: Record<string, string> = {
  'Your appeal is already awaiting review': 'errors.api.appealPending',
  'Explain your appeal in 10–1000 characters': 'errors.api.appealLength',
  'Choose a reason and keep details under 1000 characters': 'errors.api.reportDetails',
  'Another upload is in progress. Please wait for it to finish': 'errors.api.uploadInProgress',
  'Another video operation is in progress. Please wait for it to finish': 'errors.api.uploadInProgress',
  'Upload capacity reached. Try again later': 'errors.api.uploadCapacity',
  'Upload storage capacity reached. Existing uploads are saved': 'errors.api.uploadStorageFull',
  'Video capacity reached': 'errors.api.uploadCapacity',
  'Video exceeds the current upload limit': 'errors.fileOutsideLimit',
  'Upload expired. Start a new upload': 'errors.uploadExpired',
  'Upload interrupted. Please resume your upload': 'errors.uploadInterrupted',
  'Upload not received or could not be verified. Please retry': 'errors.uploadNotAccepted',
  'This Short is not approved for publication': 'errors.api.notApproved',
  'Publication is no longer approved': 'errors.api.notApproved',
  'Publication requires current approval': 'errors.api.notApproved',
  'Publication is paused': 'errors.api.publicationPaused',
  'Publication is paused or its budget is full': 'errors.api.publicationPaused',
  'Publication queue is full': 'errors.api.publicationPaused',
  'Like sponsorship is unavailable': 'errors.likesUnavailable',
  'Like sponsorship is disabled': 'errors.likesUnavailable',
  'Like sponsorship is paused or its request queue is full': 'errors.likesUnavailable',
  'Too many active Studio sessions': 'errors.api.tooManySignIns',
  'Too many pending sign-in requests': 'errors.api.tooManySignIns',
  'Too many pending sign-in requests; wait for existing challenges to expire': 'errors.api.tooManySignIns',
  'Complete or wait for existing sign-in challenges': 'errors.api.tooManySignIns',
};
const API_STATUSES: Record<number, string> = {
  401: 'signIn', 403: 'forbidden', 404: 'notFound', 409: 'conflict', 410: 'expired', 413: 'tooLarge', 429: 'tooMany',
};

export function apiErrorText(status: number, message?: string): ShortsText {
  const known = message && API_MESSAGES[message.replace(/\.$/, '')];
  const general = status >= 500 ? 'unavailable' : API_STATUSES[status];
  if (!known && (!message || !general)) return { key: 'errors.requestFailed', values: { status }, english: message };
  return { key: known || `errors.api.${general}`, english: message };
}

export function errorText(error: unknown, fallback = 'errors.tryAgain'): ShortsText {
  const { text } = (error ?? {}) as { text?: ShortsText };
  if (text) return text;
  // The browser words its own network failures, in English.
  if (error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')) return { key: 'errors.checkConnection' };
  return (error instanceof Error && error.message) || { key: fallback };
}
