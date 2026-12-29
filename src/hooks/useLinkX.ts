import { useCallback, useState } from 'react';
import { CONFIG } from '@/config';
import { track } from '@/lib/journey';
import {
  buildXAuthorizeUrl, generateCodeVerifier, generateOAuthState, getXCallbackRedirectUri,
  storeXOAuthPKCE,
} from '@/utils/xOAuth';

/** Whether this deployment can link X accounts at all. */
export const canLinkX = () => Boolean((CONFIG as any).X_OAUTH_CLIENT_ID);

/**
 * Starts linking an X account, which leaves the app for X. The callback page then has the wallet
 * confirm the link, and goes to `returnTo` when there is one. Rejects when it could not start.
 */
export function useLinkX() {
  const [connectingX, setConnectingX] = useState(false);
  const linkX = useCallback(async (address: string, returnTo?: string) => {
    setConnectingX(true);
    try {
      const redirectUri = getXCallbackRedirectUri();
      const state = generateOAuthState();
      const codeVerifier = generateCodeVerifier();
      storeXOAuthPKCE({
        state,
        codeVerifier,
        address,
        redirectUri,
        ...(returnTo ? { returnTo } : {}),
      });
      const url = await buildXAuthorizeUrl({
        clientId: (CONFIG as any).X_OAUTH_CLIENT_ID,
        redirectUri,
        state,
        codeVerifier,
      });
      // Sent by the pagehide beacon as the browser leaves for X.
      track('x_connect_start');
      window.location.href = url;
    } finally {
      setConnectingX(false);
    }
  }, []);
  return { connectingX, linkX };
}
