import {
  act, cleanup, fireEvent, render, screen,
} from '@testing-library/react';
import {
  afterEach, beforeEach, expect, it, vi,
} from 'vitest';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuTrigger,
} from '@/components/ui/ae-dropdown-menu';
import { imageReference, imageUrl } from './api';
import { CatalogImage } from './CatalogImage';
import { ViewerAccessProvider } from './ViewerAccess';
import { AccountSettingsItem } from './AccountSettingsDialog';
import { useViewerAccess } from './useViewerAccess';

const wallet = vi.hoisted(() => ({ activeAccount: 'ak_1' }));
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => wallet }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const src = imageUrl(imageReference(`bafy${'a'.repeat(55)}`))!;
const key = 'superhero:show-nsfw:v1:ak_1';
const Probe = () => {
  const { toggle } = useViewerAccess();
  return <button type="button" onClick={toggle}>Toggle</button>;
};
const page = () => (
  <ViewerAccessProvider>
    <Probe />
    <CatalogImage nsfw src={src} alt="attachment" />
    <DropdownMenu>
      <DropdownMenuTrigger>Account</DropdownMenuTrigger>
      <DropdownMenuContent><AccountSettingsItem /></DropdownMenuContent>
    </DropdownMenu>
  </ViewerAccessProvider>
);
beforeEach(() => {
  wallet.activeAccount = 'ak_1';
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('opens the settings cog and changes the browser preference without a request or signature', async () => {
  render(page());
  fireEvent.keyDown(screen.getByText('Account'), { key: 'Enter' });
  const item = await screen.findByRole('menuitem', { name: 'viewer.settings' });
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(item);
  expect(await screen.findByRole('dialog')).toBeVisible();
  const control = screen.getByRole('switch', { name: 'viewer.show' });
  expect(control).toHaveAttribute('aria-checked', 'false');
  expect(screen.queryByAltText('attachment')).toBeNull();
  fireEvent.click(control);
  expect(control).toHaveAttribute('aria-checked', 'true');
  expect(localStorage.getItem(key)).toBe('true');
  expect(screen.getByAltText('attachment')).toHaveAttribute('src', new URL('nsfw-image.webp', src).href);
  fireEvent.click(control);
  expect(localStorage.getItem(key)).toBeNull();
  expect(screen.queryByAltText('attachment')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('persists across reloads for this wallet only and defaults to hidden on disconnect', () => {
  const view = render(page());
  fireEvent.click(screen.getByText('Toggle'));
  view.unmount();
  const next = render(page());
  expect(screen.getByAltText('attachment')).toBeVisible();
  wallet.activeAccount = 'ak_2';
  next.rerender(page());
  expect(screen.queryByAltText('attachment')).toBeNull();
  wallet.activeAccount = '';
  next.rerender(page());
  fireEvent.click(screen.getByText('Toggle'));
  expect(screen.queryByAltText('attachment')).toBeNull();
  wallet.activeAccount = 'ak_1';
  next.rerender(page());
  expect(screen.getByAltText('attachment')).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it('honors other tabs and storage clearing and ignores malformed values', () => {
  localStorage.setItem(key, '1');
  render(page());
  expect(screen.queryByAltText('attachment')).toBeNull();
  localStorage.setItem(key, 'true');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
  expect(screen.getByAltText('attachment')).toBeVisible();
  localStorage.clear();
  act(() => { window.dispatchEvent(new StorageEvent('storage')); });
  expect(screen.queryByAltText('attachment')).toBeNull();
});

it('keeps content hidden when the browser blocks storage', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('disabled'); });
  render(page());
  fireEvent.click(screen.getByText('Toggle'));
  expect(screen.queryByAltText('attachment')).toBeNull();
});
