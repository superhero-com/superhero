import type { AeSdkBase } from '@aeternity/aepp-sdk';
import { CONFIG } from '@/config';
import { request, SHORTS_API } from './api';
import { publishAndWait } from './shorts-publication-session';
import { verifyShortsRelease } from './shorts-release';
import { ShortsError } from './shorts-text';
import {
  revokeCreatorSession, verifyCreatorChallenge,
  type CreatorChallenge, type CreatorLogin, type CreatorSession,
} from './shorts-wallet-session';
import type { Config, Short } from './types';

/** Throws unless the site, the API and the wallet are on the network of the verified release. */
export async function assertShortsNetwork(config: Config, sdk: Pick<AeSdkBase, 'getNodeInfo'>) {
  const { release } = await verifyShortsRelease(config);
  if (CONFIG.NETWORK !== release.network || config.network !== release.network
    || (await sdk.getNodeInfo()).nodeNetworkId !== release.network) {
    throw new ShortsError(release.network === 'ae_uat' ? 'errors.switchToTestnet' : 'errors.switchToMainnet');
  }
}

/** Has the wallet sign in as a creator. `assertCurrent` throws once the wallet has changed. */
export async function signCreatorSession(
  address: string,
  contract: string,
  signMessage: (message: string, address: string) => Promise<string>,
  assertCurrent: () => void,
): Promise<CreatorSession> {
  const c = await request<CreatorChallenge>('/auth/challenge', { address });
  assertCurrent();
  const challenge = verifyCreatorChallenge(c, address, contract);
  const signature = await signMessage(challenge, address);
  assertCurrent();
  const next = await request<CreatorLogin>('/auth/verify', { id: c.id, signature });
  try {
    assertCurrent();
    if (next.address !== address) throw new ShortsError('errors.walletChangedVerifying');
  } catch (error) {
    revokeCreatorSession({ ...next, api: SHORTS_API });
    throw error;
  }
  return {
    ...next, api: SHORTS_API, network: CONFIG.NETWORK, contract,
  };
}

/** Publishes a private draft with the creator's session: `auth` returns its token or throws. */
export const publishShort = (id: string, options: {
  auth: () => string;
  signal: AbortSignal;
  onWaiting: () => void;
  onRead?: (video: Short) => void;
}) => {
  const read = async (path: string, body?: object) => {
    const video = await request<Short>(`/${id}/${path}`, body, options.auth(), { signal: options.signal, timeout: 30000 });
    options.onRead?.(video);
    return video;
  };
  return publishAndWait(id, {
    read: () => read('publication'),
    submit: () => read('publish', {}),
    assertCurrent: options.auth,
    signal: options.signal,
    onWaiting: options.onWaiting,
  });
};
