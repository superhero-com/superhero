import i18n from '@/i18n';

/** There is no wallet to sign with: none is connected, or it did not come back. */
export class WalletNotConnectedError extends Error {
  constructor() {
    super(i18n.t('common.messages.walletNotConnected'));
    this.name = 'WalletNotConnectedError';
  }
}
