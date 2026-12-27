import {
  act, cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import { imageReference, imageUrl } from './api';
import { CatalogImage } from './CatalogImage';
import { ViewerAccessProvider } from './ViewerAccess';
import { WalletContentSettings } from './WalletContentSettings';
import { useViewerAccess } from './useViewerAccess';

const wallet = vi.hoisted(() => ({ activeAccount: 'ak_1', authenticate: vi.fn() }));
vi.mock('./useImageSession', () => ({
  useImageSession: (purpose: string) => {
    expect(purpose).toBe('nsfw');
    return wallet;
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const src = imageUrl(imageReference(`bafy${'a'.repeat(55)}`))!;
const token = 'a'.repeat(64);
const request = vi.fn();
let signedIn = false;
let preference = false;
const login = () => ({
  address: 'ak_1', token, expiresAt: Date.now() + 86400000, showNsfw: preference,
});
const Probe = () => {
  const { session, signOut } = useViewerAccess();
  return (
    <>
      <button type="button" onClick={signOut}>Disconnect</button>
      <span data-testid="viewer">{session ? 'viewing' : 'private'}</span>
    </>
  );
};
const page = (showSettings = false) => (
  <ViewerAccessProvider>
    <Probe />
    <CatalogImage src={src} alt="attachment" />
    {showSettings && <WalletContentSettings />}
  </ViewerAccessProvider>
);
beforeEach(() => {
  wallet.activeAccount = 'ak_1';
  signedIn = false;
  preference = false;
  wallet.authenticate.mockReset().mockImplementation(async () => {
    signedIn = true;
    return login();
  });
  request.mockReset().mockImplementation(async (input: string | URL, init: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/viewer/settings')) {
      const body = JSON.parse(String(init.body));
      if (!signedIn || body.address !== 'ak_1') return Response.json({ signedIn: false });
      if (typeof body.showNsfw === 'boolean') preference = body.showNsfw;
      return Response.json(login());
    }
    if (url.endsWith('/status')) return Response.json({ visibility: 'hidden' });
    if (url.endsWith('/logout')) return Response.json({ loggedOut: true });
    return new Response('example', { headers: { 'Content-Type': 'image/webp' } });
  });
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('verifies the wallet inline and allows a retry after cancellation', async () => {
  await act(async () => { render(page(true)); });
  expect(screen.getByRole('region', { name: 'viewer.settings' })).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('viewer.show')).toBeVisible();
  expect(screen.getByText('viewer.scope')).toBeVisible();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(wallet.authenticate).not.toHaveBeenCalled();
  wallet.authenticate.mockRejectedValueOnce(new Error('Cancelled'));
  fireEvent.click(screen.getByText('viewer.verify'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(preference).toBe(false);
  fireEvent.click(screen.getByText('viewer.verify'));
  const toggle = await screen.findByRole('switch');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toggle).toHaveAccessibleDescription('viewer.scope');
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
  expect(preference).toBe(true);
  expect(request).toHaveBeenCalledWith(expect.stringMatching(/viewer\/settings$/), expect.objectContaining({
    method: 'POST', credentials: 'include', body: JSON.stringify({ address: 'ak_1', showNsfw: true }),
  }));
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));
  expect(preference).toBe(false);
});

it('keeps media hidden and offers verification again after a failed save', async () => {
  signedIn = true;
  render(page(true));
  const toggle = await screen.findByRole('switch', { name: 'viewer.show' });
  request.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(toggle);
  expect(await screen.findByRole('alert')).toHaveTextContent('viewer.failed');
  expect(screen.getByText('viewer.verify')).toBeEnabled();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.getByTestId('viewer')).toHaveTextContent('private');
  expect(preference).toBe(false);
});

it('restores a signed viewer after reload, ends access on account change and never shares its cookie with image delivery', async () => {
  signedIn = true;
  preference = true;
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:private');
  const release = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const view = render(page());
  await screen.findByText('viewing');
  expect(wallet.authenticate).not.toHaveBeenCalled();
  await act(async () => { fireEvent.error(screen.getByAltText('attachment')); });
  expect(screen.getByAltText('attachment')).toHaveAttribute('src', 'blob:private');
  expect(request).toHaveBeenCalledWith(src, expect.objectContaining({
    headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', redirect: 'error', cache: 'no-store',
  }));
  wallet.activeAccount = 'ak_2';
  view.rerender(page());
  expect(screen.getByTestId('viewer')).toHaveTextContent('private');
  expect(screen.getByAltText('attachment')).toHaveAttribute('src', src);
  expect(release).toHaveBeenCalledWith('blob:private');
  await waitFor(() => expect(request).toHaveBeenCalledWith(expect.stringMatching(/viewer\/logout$/), expect.objectContaining({ method: 'POST' })));
  expect(preference).toBe(true);
});

it('keeps showing opted-in media beyond 30 minutes and rechecks the choice on focus', async () => {
  signedIn = true;
  preference = true;
  vi.useFakeTimers();
  await act(async () => { render(page()); });
  await act(async () => { await vi.advanceTimersByTimeAsync(31 * 60000); });
  expect(screen.getByTestId('viewer')).toHaveTextContent('viewing');
  preference = false;
  await act(async () => { fireEvent.focus(window); });
  expect(screen.getByTestId('viewer')).toHaveTextContent('private');
  expect(wallet.authenticate).not.toHaveBeenCalled();
});

it('drops the viewer immediately on disconnect without changing the saved choice', async () => {
  signedIn = true;
  preference = true;
  render(page());
  await screen.findByText('viewing');
  fireEvent.click(screen.getByText('Disconnect'));
  expect(screen.getByTestId('viewer')).toHaveTextContent('private');
  expect(preference).toBe(true);
});

it('hides media on a failed refresh but can still revoke the login on disconnect', async () => {
  signedIn = true;
  preference = true;
  render(page());
  await screen.findByText('viewing');
  request.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.focus(window);
  await screen.findByText('private');
  fireEvent.click(screen.getByText('Disconnect'));
  expect(request).toHaveBeenCalledWith(expect.stringMatching(/viewer\/logout$/), expect.objectContaining({
    headers: expect.objectContaining({ Authorization: `Bearer ${token}` }),
    keepalive: true,
  }));
  expect(preference).toBe(true);
});
