import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it,
} from 'vitest';
import {
  ANALYTICS_CONSENT_KEY,
  getAnalyticsConsent,
  resetAnalyticsConsentForTests,
} from '@/lib/journey/consent';
import AnalyticsConsentBanner from '../AnalyticsConsentBanner';

const TITLE = 'Opt in to earn more rewards';

const renderBanner = (path = '/', canAsk = () => true) => render(
  <MemoryRouter initialEntries={[path]}>
    <AnalyticsConsentBanner canAsk={canAsk} />
  </MemoryRouter>,
);

describe('AnalyticsConsentBanner', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAnalyticsConsentForTests();
  });
  afterEach(() => {
    window.localStorage.clear();
    resetAnalyticsConsentForTests();
  });

  it('asks a first-time visitor, with equal Allow and No thanks choices and a policy link', () => {
    renderBanner();
    const dialog = screen.getByRole('dialog', { name: TITLE });
    expect(dialog).toHaveAttribute('aria-modal', 'false');
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No thanks' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    // Asking records nothing by itself.
    expect(getAnalyticsConsent()).toBe('unset');
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_KEY)).toBeNull();
  });

  it('gives Allow and No thanks the same look, so neither is pushed', () => {
    renderBanner();
    const allow = screen.getByRole('button', { name: 'Allow' });
    const decline = screen.getByRole('button', { name: 'No thanks' });
    expect(allow.className).toBe(decline.className);
  });

  it('Allow opts in and closes', () => {
    renderBanner();
    act(() => { screen.getByRole('button', { name: 'Allow' }).click(); });
    expect(getAnalyticsConsent()).toBe('granted');
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_KEY)).toBe('granted');
    expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument();
  });

  it('No thanks keeps recording off and closes', () => {
    renderBanner();
    act(() => { screen.getByRole('button', { name: 'No thanks' }).click(); });
    expect(getAnalyticsConsent()).toBe('denied');
    expect(window.localStorage.getItem(ANALYTICS_CONSENT_KEY)).toBe('denied');
    expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument();
  });

  it.each(['granted', 'denied'])('does not ask again once answered (%s)', (answer) => {
    window.localStorage.setItem(ANALYTICS_CONSENT_KEY, answer);
    renderBanner();
    expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument();
  });

  it('does not ask where nothing would be recorded (Do Not Track, GPC, analytics off)', () => {
    renderBanner('/', () => false);
    expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument();
  });

  it('stays clear of the chat composer', () => {
    renderBanner('/chat');
    expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument();
  });
});
