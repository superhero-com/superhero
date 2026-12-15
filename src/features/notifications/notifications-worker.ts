import { trustedScriptUrl } from '@/utils/trustedTypes';

const WORKER_URL = '/notifications-sw.js';

/**
 * The notifications worker's registration once its worker runs, registered
 * unless it already is. Not `navigator.serviceWorker.ready`: that resolves with
 * the worker whose scope is closest to the page, which on a chat page is chat's.
 */
export async function notificationsWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  const script = (existing?.active ?? existing?.waiting ?? existing?.installing)?.scriptURL;
  const registration = existing && script?.endsWith(WORKER_URL)
    ? existing
    // `register` is a TrustedScriptURL sink: under the enforcing CSP a bare string throws.
    : await navigator.serviceWorker.register(trustedScriptUrl(WORKER_URL), { scope: '/' });
  const worker = registration.installing ?? registration.waiting;
  if (!registration.active && worker) {
    await new Promise<void>((resolve) => {
      const settled = () => {
        if (worker.state === 'activated' || worker.state === 'redundant') resolve();
      };
      worker.addEventListener('statechange', settled);
      settled();
    });
  }
  return registration;
}
