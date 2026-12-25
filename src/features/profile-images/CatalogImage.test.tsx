import {
  act, cleanup, fireEvent, render,
} from '@testing-library/react';
import {
  afterEach, expect, it, vi,
} from 'vitest';
import { imageReference, imageUrl } from './api';
import { CatalogImage } from './CatalogImage';

const url = imageUrl(imageReference(`bafy${'a'.repeat(55)}`), 'preview')!;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shows a neutral fallback and restores the correct variant only after clearance', async () => {
  vi.useFakeTimers();
  const check = vi.fn()
    .mockResolvedValueOnce(Response.json({ visibility: 'pending' }))
    .mockResolvedValueOnce(Response.json({ visibility: 'visible' }));
  vi.stubGlobal('fetch', check);
  const view = render(<CatalogImage src={url} alt="preview" fallback={<span>Waiting</span>} />);
  expect(check).not.toHaveBeenCalled();
  await act(async () => { fireEvent.error(view.getByAltText('preview')); });
  expect(view.getByText('Waiting')).toBeInTheDocument();
  expect(view.container.querySelector('img')).toBeNull();
  expect(check.mock.calls[0][0].href).toBe(new URL('status', url).href);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(view.getByAltText('preview')).toHaveAttribute('src', url);
  fireEvent.error(view.getByAltText('preview'));
  expect(check).toHaveBeenCalledTimes(2);
});

it('stops on a hidden image and resets when the reference changes', async () => {
  vi.useFakeTimers();
  const check = vi.fn().mockResolvedValue(Response.json({ visibility: 'hidden' }));
  vi.stubGlobal('fetch', check);
  const view = render(<CatalogImage src={url} alt="old" />);
  await act(async () => { fireEvent.error(view.getByAltText('old')); });
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
  expect(check).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('img')).toBeNull();
  view.rerender(<CatalogImage src={imageUrl(imageReference(`bafy${'b'.repeat(55)}`))!} alt="new" />);
  expect(view.getByAltText('new')).toBeInTheDocument();
});

it('never sends a status request to an external attachment origin', () => {
  const check = vi.fn();
  vi.stubGlobal('fetch', check);
  const view = render(<CatalogImage src="https://media.example/legacy.gif" alt="legacy" />);
  fireEvent.error(view.getByAltText('legacy'));
  expect(check).not.toHaveBeenCalled();
});
