import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { articleSignInMessage, useArticleSession } from '../use-article-session';

const signMessage = vi.fn();
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => ({ activeAccount: 'ak_writer', signMessage }) }));

it('signs the challenge as the account it names and opens a session with it', async () => {
  const id = 'a'.repeat(48);
  const expiresAt = Date.now() + 60_000;
  const message = articleSignInMessage(window.location.origin, 'ak_writer', id, expiresAt);
  const session = { token: 'session', address: 'ak_writer', expiresAt };
  const api = vi.fn()
    .mockResolvedValueOnce(Response.json({ id, message, expiresAt }))
    .mockResolvedValueOnce(Response.json(session));
  vi.stubGlobal('fetch', api);
  signMessage.mockResolvedValue('signature');
  const { result } = renderHook(useArticleSession);

  await expect(result.current.authenticate()).resolves.toEqual(session);
  expect(signMessage).toHaveBeenCalledExactlyOnceWith(message, 'ak_writer');
  expect(JSON.parse(api.mock.lastCall![1].body)).toEqual({ id, signature: 'signature' });
});
