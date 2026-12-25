import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import { imageReference, imageUrl } from './api';
import { CatalogImage } from './CatalogImage';
import { ViewerAccessProvider, ViewerSetting } from './ViewerAccess';

const wallet = vi.hoisted(() => ({ activeAccount: 'ak_1', authenticate: vi.fn() }));
vi.mock('./useImageSession', () => ({
  useImageSession: (purpose: string) => {
    expect(purpose).toBe('nsfw');
    return wallet;
  },
}));

const src = imageUrl(imageReference(`bafy${'a'.repeat(55)}`))!;
const page = () => (
  <ViewerAccessProvider>
    <ViewerSetting />
    <CatalogImage src={src} alt="attachment" />
  </ViewerAccessProvider>
);
const token = 'a'.repeat(64);
const request = vi.fn();
beforeEach(() => {
  wallet.activeAccount = 'ak_1';
  wallet.authenticate.mockResolvedValue({ address: 'ak_1', token, expiresAt: Date.now() + 60000 });
  request.mockImplementation(async (url: string) => {
    if (String(url).endsWith('status')) return Response.json({ visibility: 'hidden' });
    if (String(url).endsWith('logout')) return Response.json({ loggedOut: true });
    return new Response('example', { headers: { 'Content-Type': 'image/webp' } });
  });
  vi.stubGlobal('fetch', request);
});
afterEach(() => vi.restoreAllMocks());

it('requires the signed switch, sends authorization only for the catalog file and drops it on wallet change', async () => {
  const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:private');
  const release = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const view = render(page());
  const toggle = screen.getByRole('switch');
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  await act(async () => { fireEvent.error(screen.getByAltText('attachment')); });
  expect(request).toHaveBeenCalledTimes(1);
  expect(make).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(toggle); });
  await act(async () => { fireEvent.error(screen.getByAltText('attachment')); });
  expect(screen.getByAltText('attachment')).toHaveAttribute('src', 'blob:private');
  expect(request).toHaveBeenCalledWith(src, expect.objectContaining({
    headers: { Authorization: `Bearer ${token}` }, redirect: 'error', cache: 'no-store',
  }));
  wallet.activeAccount = 'ak_2';
  view.rerender(page());
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByAltText('attachment')).toHaveAttribute('src', src);
  expect(release).toHaveBeenCalledWith('blob:private');
  await waitFor(() => expect(request).toHaveBeenCalledWith(expect.stringMatching(/viewer\/logout$/), expect.objectContaining({ method: 'POST' })));
});

it('stays off after a cancelled signature and returns to off after expiry', async () => {
  vi.useFakeTimers();
  wallet.authenticate.mockRejectedValueOnce(new Error('Canceled'));
  render(page());
  const toggle = screen.getByRole('switch');
  await act(async () => { fireEvent.click(toggle); });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  await act(async () => { fireEvent.click(toggle); });
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  await act(async () => { await vi.advanceTimersByTimeAsync(61000); });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
});
