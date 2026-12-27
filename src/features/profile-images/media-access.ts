import { CONFIG } from '@/config';
import type { ImageConfig } from './api';

export const LIVE_PUBLISHER = 'https://superhero.com';

// Only a known first-party publishing site may be offered as a destination.
// Never navigate to an arbitrary origin supplied by an API response.
export function requiresLivePublisher(config: ImageConfig): boolean {
  return config.enabled && config.network === 'ae_mainnet' && CONFIG.NETWORK === 'ae_mainnet'
    && config.origin === LIVE_PUBLISHER && window.location.origin !== LIVE_PUBLISHER;
}

const messages = {
  site: 'Wallet verification isn’t enabled on this site. Open Superhero on the official site to continue.',
  serviceNetwork: 'This site and its upload service are on different networks.',
  network: 'Switch your wallet to the website’s network.',
  unavailable: 'Image uploads are unavailable.',
  invalid: 'Invalid image sign-in request.',
  changed: 'Your wallet changed. Please try again.',
};

export class MediaAccessError extends Error {
  constructor(readonly reason: keyof typeof messages) {
    super(messages[reason]);
    this.name = 'MediaAccessError';
  }
}
