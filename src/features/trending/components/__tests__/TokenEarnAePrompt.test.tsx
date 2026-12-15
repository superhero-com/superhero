import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Provider as JotaiProvider, createStore } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { balanceAtom } from '@/atoms/walletAtoms';
import TokenEarnAePrompt, {
  TOKEN_EARN_PROMPT_DISMISSED_KEY,
  resetTokenEarnPromptForTests,
} from '../TokenEarnAePrompt';

const journey = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/lib/journey', () => journey);

const mockAeSdk: { activeAccount: string | undefined } = { activeAccount: undefined };
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => mockAeSdk }));

const mockReward = {
  status: null as Record<string, unknown> | null,
  statusLoading: false,
  statusUnavailable: false,
  isXLinked: false,
  onboardingComplete: false,
};
vi.mock('@/hooks/useXPostingReward', () => ({ useXPostingReward: () => mockReward }));

const AK = 'ak_2swhLkgBPeeADxVTAVCJnZLY5NZtCFiM93JxsEaMuC59euuFRQ';
const TITLE = 'Earn AE on X';

// Balance per account in aettos, as the wallet store holds it. A missing entry = not loaded yet.
let balances: Record<string, number> = {};

const renderPrompt = () => {
  const store = createStore();
  store.set(balanceAtom, balances);
  return render(
    <JotaiProvider store={store}>
      <MemoryRouter initialEntries={['/trends/tokens/WORD']}>
        <Routes>
          <Route path="/trends/tokens/:tokenName" element={<TokenEarnAePrompt />} />
          <Route path="/trends/invite" element={<div>rewards page</div>} />
          <Route path="/users/:address" element={<div>profile page</div>} />
        </Routes>
      </MemoryRouter>
    </JotaiProvider>,
  );
};

describe('TokenEarnAePrompt', () => {
  beforeEach(() => {
    window.localStorage.clear();
    journey.track.mockClear();
    resetTokenEarnPromptForTests();
    mockAeSdk.activeAccount = undefined;
    // Signed-in cases start from an empty wallet, the only one the prompt is for.
    balances = { [AK]: 0 };
    Object.assign(mockReward, {
      status: null,
      statusLoading: false,
      statusUnavailable: false,
      isXLinked: false,
      onboardingComplete: false,
    });
  });
  afterEach(() => { window.localStorage.clear(); });

  it('signed out: shows the welcome reward and opens the rewards page', () => {
    renderPrompt();
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument();
    expect(screen.getByText(/earn 50\sAE/)).toBeInTheDocument();
    expect(journey.track).not.toHaveBeenCalled();
    act(() => { screen.getByRole('button', { name: 'See how to earn' }).click(); });
    expect(screen.getByText('rewards page')).toBeInTheDocument();
    expect(journey.track.mock.calls).toEqual([['earn_ae_card_click']]);
  });

  it('signed in without X: Link X opens the profile editor at the X section', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started' };
    renderPrompt();
    act(() => { screen.getByRole('button', { name: 'Link X' }).click(); });
    expect(screen.getByText('profile page')).toBeInTheDocument();
  });

  it('uses the welcome amount the API reports', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started', onboarding_amount_ae: '75' };
    mockReward.isXLinked = true;
    renderPrompt();
    expect(screen.getByText(/earn 75\sAE/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post & earn' })).toBeInTheDocument();
  });

  it('after the welcome reward: points at per-post rewards', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'paid' };
    mockReward.isXLinked = true;
    mockReward.onboardingComplete = true;
    renderPrompt();
    expect(screen.getByText(/10 to 30\sAE per post/)).toBeInTheDocument();
  });

  it('signed in with AE: hidden', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started' };
    balances = { [AK]: 1e18 };
    renderPrompt();
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
  });

  it('signed in with any AE at all, even dust: hidden', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started' };
    balances = { [AK]: 1 };
    renderPrompt();
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
  });

  it('signed in, balance not loaded yet: hidden', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started' };
    balances = {};
    renderPrompt();
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
  });

  it('signed in with an empty wallet: shown', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started' };
    renderPrompt();
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument();
  });

  it('another account holding AE does not hide it for an empty one', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.status = { onboarding_status: 'not_started' };
    balances = { [AK]: 0, ak_other: 5e18 };
    renderPrompt();
    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument();
  });

  it('stays hidden while the status loads or cannot be read', () => {
    mockAeSdk.activeAccount = AK;
    mockReward.statusLoading = true;
    const { unmount } = renderPrompt();
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
    unmount();

    mockReward.statusLoading = false;
    mockReward.statusUnavailable = true;
    renderPrompt();
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
  });

  it('closes and stays closed on this device', () => {
    const { unmount } = renderPrompt();
    act(() => { screen.getByRole('button', { name: 'Hide Earn AE' }).click(); });
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(TOKEN_EARN_PROMPT_DISMISSED_KEY)).toBe('1');
    unmount();

    resetTokenEarnPromptForTests();
    renderPrompt();
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
  });
});
