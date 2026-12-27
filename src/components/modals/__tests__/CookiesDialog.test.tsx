import { fireEvent, render, screen } from '@testing-library/react';
import {
  afterEach, expect, it, vi,
} from 'vitest';
import { clearAnalyticsConsent, getAnalyticsConsent } from '@/lib/journey/consent';
import CookiesDialog from '../CookiesDialog';

const enabled = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/journey', async () => ({
  ...await import('@/lib/journey/consent'),
  canAskForAnalyticsConsent: enabled,
}));

afterEach(() => {
  clearAnalyticsConsent();
  enabled.mockReturnValue(true);
});

it.each([['Allow', 'granted'], ['No thanks', 'denied']])('records the explicit choice %s and closes', (label, value) => {
  const close = vi.fn();
  render(<CookiesDialog onClose={close} />);
  expect(getAnalyticsConsent()).toBe('unset');
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(getAnalyticsConsent()).toBe(value);
  expect(close).toHaveBeenCalledOnce();
});

it('does not request permission when analytics are disabled', () => {
  enabled.mockReturnValue(false);
  const close = vi.fn();
  render(<CookiesDialog onClose={close} />);
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(close).toHaveBeenCalledOnce();
  expect(getAnalyticsConsent()).toBe('unset');
});
