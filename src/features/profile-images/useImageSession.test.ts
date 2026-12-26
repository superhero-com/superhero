import { act, renderHook, waitFor } from '@testing-library/react';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import { useImageSession } from './useImageSession';

const mocks = vi.hoisted(() => ({
  activeAccount: 'ak_alice',
  request: vi.fn(),
  signMessage: vi.fn(),
  sdk: { getNodeInfo: vi.fn() },
}));
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => mocks }));
vi.mock('@/config', () => ({ CONFIG: { NETWORK: 'ae_uat' } }));
vi.mock('./api', () => ({ imageRequest: mocks.request }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activeAccount = 'ak_alice';
  mocks.sdk.getNodeInfo.mockResolvedValue({ nodeNetworkId: 'ae_uat' });
});

it('signs the challenge as the account it names and opens a session with it', async () => {
  const id = 'a'.repeat(48);
  const expiresAt = Date.now() + 60000;
  const { origin } = window.location;
  const message = `Superhero profile images\nOrigin: ${origin}\nNetwork: ae_uat\nContract: ct_release\nAddress: ak_alice\nNonce: ${id}\nExpires: ${new Date(expiresAt).toISOString()}\nAllow image uploads for 30 minutes. Changing your avatar or cover requires a separate signature. No tokens are transferred.`;
  const session = { token: 'session', address: 'ak_alice', expiresAt };
  mocks.request.mockImplementation(async (path: string) => ({
    '/config': {
      enabled: true, network: 'ae_uat', contract: 'ct_release', origin,
    },
    '/auth/challenge': { id, expiresAt, message },
    '/auth/verify': session,
  })[path]);
  mocks.signMessage.mockResolvedValue('signature');
  const { result } = renderHook(useImageSession);

  await expect(result.current.authenticate()).resolves.toEqual(session);
  expect(mocks.signMessage).toHaveBeenCalledExactlyOnceWith(message, 'ak_alice');
  expect(mocks.request).toHaveBeenLastCalledWith('/auth/verify', { id, signature: 'signature' });
});

it('signs only the exact content settings challenge and loads the saved choice', async () => {
  const id = 'b'.repeat(48);
  const expiresAt = Date.now() + 60000;
  const { origin } = window.location;
  const message = `Superhero content settings\nOrigin: ${origin}\nNetwork: ae_uat\nContract: ct_release\nAddress: ak_alice\nNonce: ${id}\nExpires: ${new Date(expiresAt).toISOString()}\nSign in to view and change your NSFW setting for images and Shorts. Your choice is saved until you change it. This grants no upload or spending permission. No tokens are transferred.`;
  const session = {
    token: 'c'.repeat(64), address: 'ak_alice', expiresAt, showNsfw: true,
  };
  const challenge = { id, expiresAt, message };
  mocks.request.mockImplementation(async (path: string) => ({
    '/config': {
      enabled: true, network: 'ae_uat', contract: 'ct_release', origin,
    },
    '/auth/challenge': challenge,
    '/auth/viewer/verify': session,
  })[path]);
  mocks.signMessage.mockResolvedValue('viewing-signature');
  const { result } = renderHook(() => useImageSession('nsfw'));
  await expect(result.current.authenticate()).resolves.toEqual(session);
  expect(mocks.request).toHaveBeenLastCalledWith('/auth/viewer/verify', {
    id, signature: 'viewing-signature',
  });
  challenge.message = message.replace('content settings', 'profile images');
  await expect(result.current.authenticate()).rejects.toThrow('Invalid image sign-in request');
  expect(mocks.signMessage).toHaveBeenCalledExactlyOnceWith(message, 'ak_alice');
});

it.each(['/config', '/auth/challenge'])('stops sign-in before prompting a changed wallet after %s', async (stage) => {
  let finish!: (value: unknown) => void;
  const id = 'a'.repeat(48);
  const expiresAt = Date.now() + 60000;
  const config = {
    enabled: true, network: 'ae_uat', contract: 'ct_release', origin: window.location.origin,
  };
  const challenge = {
    id,
    expiresAt,
    message: `Superhero profile images\nOrigin: ${config.origin}\nNetwork: ae_uat\nContract: ct_release\nAddress: ak_alice\nNonce: ${id}\nExpires: ${new Date(expiresAt).toISOString()}\nAllow image uploads for 30 minutes. Changing your avatar or cover requires a separate signature. No tokens are transferred.`,
  };
  mocks.request.mockImplementation((path: string) => {
    if (path === stage) return new Promise((resolve) => { finish = resolve; });
    return Promise.resolve(path === '/config' ? config : challenge);
  });
  const { result, rerender } = renderHook(useImageSession);
  let pending!: Promise<unknown>;
  act(() => { pending = result.current.authenticate().catch((error) => error); });
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  mocks.activeAccount = 'ak_bob';
  rerender();
  await act(async () => {
    finish(stage === '/config' ? config : challenge);
    await pending;
  });
  expect(await pending).toMatchObject({ message: 'Your wallet changed. Please try again.' });
  expect(mocks.signMessage).not.toHaveBeenCalled();
  expect(mocks.request.mock.calls.some(([path]) => path === '/auth/verify')).toBe(false);
});
