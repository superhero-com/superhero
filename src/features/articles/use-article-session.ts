import { useCallback, useRef } from 'react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { signAndVerifyLinkMessage } from '@/utils/signLinkMessage';
import { articleRequest } from './api';
import { ARTICLES_DEMO } from './config';

export interface ArticleSession { token: string; address: string; expiresAt: number }

/** The exact text the API asks the writer to sign. Anything else is refused. */
export const articleSignInMessage = (
  origin: string,
  address: string,
  nonce: string,
  expiresAt: number,
) => [
  'Superhero articles',
  `Origin: ${origin}`,
  `Address: ${address}`,
  `Nonce: ${nonce}`,
  `Expires: ${new Date(expiresAt).toISOString()}`,
  'Allow saving, publishing and deleting your articles for 30 minutes. No tokens are transferred.',
].join('\n');

/** A short signed session for article writes, like Shorts Studio and profile images. */
export function useArticleSession() {
  const { activeAccount, signMessage } = useAeSdk();
  const current = useRef(activeAccount);
  current.current = activeAccount;
  const session = useRef<ArticleSession | undefined>(undefined);
  if (session.current?.address !== activeAccount) session.current = undefined;

  const authenticate = useCallback(async (): Promise<ArticleSession> => {
    const address = activeAccount;
    if (!address) throw new Error('Connect your wallet to continue.');
    if (ARTICLES_DEMO) return { token: 'demo', address, expiresAt: Date.now() + 30 * 60 * 1000 };
    if (session.current && session.current.expiresAt > Date.now() + 30000) return session.current;
    const challenge = await articleRequest<{ id: string; message: string; expiresAt: number }>('POST', '/auth/challenge', { address });
    if (current.current !== address) throw new Error('Your wallet changed. Please try again.');
    const { origin } = window.location;
    const expected = articleSignInMessage(origin, address, challenge.id, challenge.expiresAt);
    const validId = /^[a-f0-9]{48}$/.test(challenge.id);
    if (challenge.message !== expected || !validId || challenge.expiresAt < Date.now()) {
      throw new Error('Invalid article sign-in request.');
    }
    const signature = await signAndVerifyLinkMessage(address, signMessage, challenge.message);
    if (current.current !== address) throw new Error('Your wallet changed. Please try again.');
    const result = await articleRequest<ArticleSession>('POST', '/auth/verify', { id: challenge.id, signature });
    if (result.address !== address || current.current !== address) throw new Error('Your wallet changed. Please try again.');
    session.current = result;
    return result;
  }, [activeAccount, signMessage]);

  return { authenticate, activeAccount, current };
}
