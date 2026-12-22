import { AeSdkAepp, type Encoded, getTransactionSignerAddress } from '@aeternity/aepp-sdk';
import { AccountChangedError } from './pinSigner';

/**
 * `signed`, once it is known to come from the account `requested` was built for. A wallet on
 * another account can put that one in instead, and the app would then record the action for the
 * wrong account.
 */
export function requireSameSender(
  requested: Encoded.Transaction,
  signed: Encoded.Transaction,
): Encoded.Transaction {
  if (getTransactionSignerAddress(signed) !== getTransactionSignerAddress(requested)) {
    throw new AccountChangedError();
  }
  return signed;
}

/**
 * The extension's SDK, with every transaction it returns held to `requireSameSender`, and accounts
 * that outlive the session they were resolved in.
 */
export class SenderCheckedAepp extends AeSdkAepp {
  // eslint-disable-next-line no-underscore-dangle
  _resolveAccount(other?: Parameters<AeSdkAepp['_resolveAccount']>[0]) {
    // eslint-disable-next-line no-underscore-dangle
    const account = super._resolveAccount(other);
    // Given as an object, it was resolved, and wrapped, before.
    if (account === other) return account;
    const sign = account.signTransaction.bind(account);
    account.signTransaction = async (tx, options) => requireSameSender(tx, await sign(tx, options));
    // The SDK hands over the connection open now. Once that closes nobody answers on it, so an
    // action still holding the account would wait forever, even after the wallet reconnected.
    Object.defineProperty(account, '_rpcClient', {
      get: () => {
        this._ensureConnected(); // eslint-disable-line no-underscore-dangle
        return this.rpcClient;
      },
    });
    return account;
  }
}
