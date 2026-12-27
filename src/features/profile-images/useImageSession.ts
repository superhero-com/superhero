import { useEffect, useRef, useState } from 'react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { CONFIG } from '@/config';
import { imageRequest, ImageConfig, ImageSession } from './api';
import { LIVE_PUBLISHER, MediaAccessError, requiresLivePublisher } from './media-access';

export function useImageSession(feature?: 'post' | 'nsfw' | 'article') {
  // The article storage API uses a post-media session even for text-only documents.
  const purpose = feature === 'article' ? 'post' : feature;
  const [liveEditorOnly, setLiveEditorOnly] = useState(false);
  useEffect(() => {
    if (feature !== 'article' || window.location.origin === LIVE_PUBLISHER) return undefined;
    const controller = new AbortController();
    // This public capability check never requests a wallet challenge or sends a draft.
    imageRequest<ImageConfig>('/config', undefined, undefined, controller.signal)
      .then((config) => {
        if (!controller.signal.aborted) setLiveEditorOnly(requiresLivePublisher(config));
      }).catch(() => { /* Recheck before signing. */ });
    return () => controller.abort();
  }, [feature]);

  const {
    activeAccount, signMessage, signAddressLink, sdk,
  } = useAeSdk();
  const current = useRef(activeAccount);
  current.current = activeAccount;
  const session = useRef<ImageSession | undefined>(undefined);
  if (session.current?.address !== activeAccount) session.current = undefined;
  const invalidate = () => { session.current = undefined; };
  const authenticate = async () => {
    const address = activeAccount;
    if (!address) throw new Error('Connect your wallet to continue.');
    const assertCurrent = () => {
      if (current.current !== address) throw new MediaAccessError('changed');
    };
    const config = await imageRequest<ImageConfig>('/config');
    assertCurrent();
    if (!config.enabled || (purpose === 'post' && !config.posts)) throw new MediaAccessError('unavailable');
    if (config.network !== CONFIG.NETWORK) throw new MediaAccessError('serviceNetwork');
    if (config.origin !== window.location.origin) {
      invalidate();
      if (feature === 'article') setLiveEditorOnly(requiresLivePublisher(config));
      throw new MediaAccessError('site');
    }
    if ((await sdk.getNodeInfo()).nodeNetworkId !== config.network) throw new MediaAccessError('network');
    assertCurrent();
    if (purpose !== 'nsfw' && session.current && session.current.expiresAt > Date.now() + 30000) return session.current;
    const challenge = await imageRequest<{ id: string; message: string; expiresAt: number }>('/auth/challenge', { address, purpose });
    assertCurrent();
    const uploadTitle = purpose === 'post' ? 'Superhero post images' : 'Superhero profile images';
    const title = purpose === 'nsfw' ? 'Superhero content settings' : uploadTitle;
    const action = purpose === 'post' ? 'Publishing a post requires a separate signature.' : 'Changing your avatar or cover requires a separate signature.';
    const permission = purpose === 'nsfw'
      ? 'Sign in to view and change your NSFW setting for images and Shorts. Your choice is saved until you change it. This grants no upload or spending permission.'
      : `Allow image uploads for 30 minutes. ${action}`;
    const expected = `${title}\nOrigin: ${config.origin}\nNetwork: ${config.network}\nContract: ${config.contract}\nAddress: ${address}\nNonce: ${challenge.id}\nExpires: ${new Date(challenge.expiresAt).toISOString()}\n${permission} No tokens are transferred.`;
    if (challenge.message !== expected || !/^[a-f0-9]{48}$/.test(challenge.id) || challenge.expiresAt < Date.now()) throw new MediaAccessError('invalid');
    const signature = await signMessage(challenge.message, address);
    if (current.current !== address) throw new MediaAccessError('changed');
    const result = await imageRequest<ImageSession>(purpose === 'nsfw' ? '/auth/viewer/verify' : '/auth/verify', { id: challenge.id, signature });
    if (result.address !== address || current.current !== address) {
      if (purpose === 'nsfw' && /^[a-f0-9]{64}$/.test(result.token)) {
        imageRequest('/auth/viewer/logout', {}, result.token).catch(() => {});
      }
      throw new MediaAccessError('changed');
    }
    if (purpose === 'nsfw') {
      if (typeof result.showNsfw !== 'boolean' || !/^[a-f0-9]{64}$/.test(result.token) || !Number.isSafeInteger(result.expiresAt)
        || result.expiresAt <= Date.now()) throw new Error('Invalid viewing session.');
    } else session.current = result;
    return result;
  };
  return {
    authenticate, activeAccount, signAddressLink, current, invalidate, liveEditorOnly,
  };
}
