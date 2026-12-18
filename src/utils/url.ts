import { COMMON_CONFIG } from '../config';
import { IS_MOBILE } from './constants';

export function createDeepLinkUrl({ type, callbackUrl, ...params }: Record<string, string>) {
  const baseUrl = IS_MOBILE ? 'superhero://' : `${COMMON_CONFIG.WALLET_URL}/`;
  const url = new URL(type, baseUrl);
  if (callbackUrl) {
    url.searchParams.set('x-success', callbackUrl);
    url.searchParams.set('x-cancel', callbackUrl);
  }
  Object.entries(params)
    .filter(([, v]) => v != null)
    .forEach(([k, v]) => url.searchParams.set(k, String(v)));
  return url.toString();
}

/** `signal` withdraws the request: on mobile it stops the web wallet opening in the app's place. */
export const openDeepLink = ({
  type,
  target = '_self',
  windowFeatures,
  ...params
}: {
  type: string;
  successUrl?: string;
  cancelUrl?: string;
  [key: string]: string;
}, signal?: AbortSignal): Window | null => {
  // Build the deep link URL (superhero://)
  const deepLink = new URL(`superhero://${type}`);
  // Build the fallback web URL
  const webUrl = new URL(`${COMMON_CONFIG.WALLET_URL}/${type}`);
  Object.entries(params)
    .filter(([, value]: any) => ![undefined, null].includes(value))
    .forEach(([name, value]: any) => {
      deepLink.searchParams.set(name, String(value));
      webUrl.searchParams.set(name, String(value));
    });

  if (!IS_MOBILE) {
    return window.open(webUrl.toString(), target, windowFeatures);
  }

  const fallbackTimeout = setTimeout(() => {
    // App didn't open — redirect to web wallet
    window.open(webUrl.toString(), target);
  }, 1500);

  // If the app opens, the page loses focus — cancel the fallback
  window.addEventListener('blur', () => clearTimeout(fallbackTimeout), { once: true });
  signal?.addEventListener('abort', () => clearTimeout(fallbackTimeout), { once: true });

  // Try to open the deep link
  // deep link should always open in the same window.
  return window.open(deepLink.toString(), '_self', windowFeatures);
};
