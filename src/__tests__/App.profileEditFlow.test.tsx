/** Signing in from the navigation opens the profile editor with a skip button and a redirect. */
import type { ReactNode } from 'react';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { createStore, Provider, useAtomValue } from 'jotai';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { chainNamesAtom } from '@/atoms/walletAtoms';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import App from '../App';

const FIRST = 'ak_first';
const SECOND = 'ak_second';

const { mockPassThrough, mockNothing, mockInitSdk } = vi.hoisted(() => ({
  mockPassThrough: ({ children }: { children: ReactNode }) => children,
  mockNothing: () => null,
  mockInitSdk: () => {},
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: useAtomValue(activeAccountAtom), initSdk: mockInitSdk, sdkInitialized: false,
  }),
}));
vi.mock('@/hooks/useAccount', () => ({ useAccount: () => ({ loadAccountData: () => {} }) }));
vi.mock('@/hooks/useWalletConnect', () => ({ useWalletConnect: () => ({}) }));
vi.mock('@/hooks/usePreferredChainName', () => ({ usePreferredChainNameSync: () => {} }));
vi.mock('@/lib/journey', () => ({ useJourneyPageViews: () => {}, track: () => {} }));

vi.mock('@/routes', () => ({
  routes: [{
    path: '*',
    Component: () => <output aria-label="Path">{useLocation().pathname}</output>,
  }],
}));
vi.mock('@/features/notifications', () => ({
  NotificationsProvider: mockPassThrough, NotificationBell: mockNothing,
}));
vi.mock('@/features/chat/provider/chat.provider', () => ({ ChatProvider: mockPassThrough }));
vi.mock('@/features/trending/components/Invitation/CollectInvitationLinkCard', () => ({ default: mockNothing }));
vi.mock('@/features/shorts/shorts-wallet-sync', () => ({ default: mockNothing }));
vi.mock('@/features/calendar/CalendarWatcher', () => ({ CalendarWatcher: mockNothing }));
vi.mock('@/components/GlobalNewAccountEducation', () => ({ default: mockNothing }));
vi.mock('@/components/FeedbackButton', () => ({ default: mockNothing }));
vi.mock('@/components/PwaInstallPrompt', () => ({ PwaInstallPrompt: mockNothing }));
vi.mock('@/components/PwaInstallGuide', () => ({
  PwaInstallFab: mockNothing, PwaInstallGuide: mockNothing,
}));
vi.mock('@/components/MobileAppInstall', () => ({ MobileAppInstallDialog: mockNothing }));
vi.mock('@/components/AnalyticsConsentBanner', () => ({ default: mockNothing }));
vi.mock('@/components/layout/app-header/MobileAppHeader', () => ({ default: mockNothing }));
vi.mock('@/components/layout/app-header/HeaderWalletButton', () => ({ default: mockNothing }));
vi.mock('@/components/layout/LanguageSwitcher', () => ({ default: mockNothing }));
vi.mock('@/components/AddressAvatar', () => ({ default: mockNothing }));

vi.mock('@/components/modals/OnboardingModal', () => ({
  default: ({ onClose, onConnected }: {
    onClose: () => void; onConnected: (address: string) => void;
  }) => (
    <button type="button" onClick={() => { onClose(); onConnected(FIRST); }}>Use test wallet</button>
  ),
}));
vi.mock('@/components/modals/ProfileEditModal', () => ({
  default: ({ open, showSkip, onClose }: {
    open: boolean; showSkip: boolean; onClose: (updatedProfile?: object) => void;
  }) => (open ? (
    <div role="dialog" aria-label="Profile editor">
      {showSkip ? <button type="button">Skip</button> : null}
      <button type="button" onClick={() => onClose({})}>Save</button>
    </div>
  ) : null),
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe = vi.fn();

    disconnect = vi.fn();
  });
});

const editor = () => screen.findByRole('dialog', { name: 'Profile editor' });

const signInFrom = async (navigation: string) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: navigation === 'Mobile navigation' && query.includes('max-width'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const store = createStore();
  // The optional profile editor follows mandatory name setup for both test wallets.
  store.set(chainNamesAtom, { [FIRST]: 'first.chain', [SECOND]: 'second.chain' });
  render(
    <Provider store={store}><MemoryRouter><App /></MemoryRouter></Provider>,
  );
  const switchTo = (address: string) => act(() => store.set(activeAccountAtom, address));
  expect(screen.getAllByRole('navigation')).toHaveLength(1);
  fireEvent.click(within(screen.getByRole('navigation', { name: navigation }))
    .getByRole('button', { name: 'Profile' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Use test wallet' }));
  switchTo(FIRST);
  await editor();
  return { switchTo };
};

describe.each(['Main', 'Mobile navigation'])('the profile editor after signing in from "%s"', (navigation) => {
  it('can be skipped, and saving opens the profile', async () => {
    await signInFrom(navigation);
    expect(within(await editor()).getByRole('button', { name: 'Skip' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByLabelText('Path')).toHaveTextContent(`/users/${FIRST}`));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is an ordinary editor for an account switched to since', async () => {
    const { switchTo } = await signInFrom(navigation);
    switchTo(SECOND);
    expect(within(await editor()).queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Path')).toHaveTextContent(/^\/$/);
  });
});
