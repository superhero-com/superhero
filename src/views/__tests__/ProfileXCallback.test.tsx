import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { walletInfoAtom } from '@/atoms/walletAtoms';
import ProfileXCallback from '@/views/ProfileXCallback';
import {
  X_LINK_CHANGE_POLL_MS, X_LINK_CHANGE_TIMEOUT_MS,
  clearConfirmedXLinks, pendingXLinkChange, trackXLinkChange,
} from '@/utils/confirmedXLink';

const mockFetch = vi.fn();
const mockGetAndClearXOAuthPKCE = vi.fn();
const mockAddStaticAccount = vi.fn();
const mockCompleteXAddressLink = vi.fn();
const mockNotifySubmitted = vi.fn();
const mockNotifyPending = vi.fn();
const mockGetAccount = vi.fn();
const mockNotifyConfirmed = vi.fn();
const mockNotifyError = vi.fn();

let mockActiveAccount = 'ak_other';

// The chain is asked before the API; these tests are about the API.
vi.mock('@/utils/apiRead', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, isTransactionMined: vi.fn().mockResolvedValue(false) };
});

vi.mock('@/features/transaction-notification', () => ({
  TxPayloadType: { LinkX: 'link_x', UnlinkX: 'unlink_x' },
  useTransactionNotification: () => ({
    notifySubmitted: (...args: any[]) => mockNotifySubmitted(...args),
    notifyPending: (...args: any[]) => mockNotifyPending(...args),
    notifyConfirmed: (...args: any[]) => mockNotifyConfirmed(...args),
    notifyError: (...args: any[]) => mockNotifyError(...args),
  }),
}));

vi.mock('@/hooks/useXPostingReward', () => ({
  X_POSTING_REWARD_QUERY_KEY: 'xPostingRewardStatus',
}));

vi.mock('@/api/backend', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    SuperheroApi: {
      ...actual.SuperheroApi,
      // The link tracker's question: does the account record show X yet?
      getAccount: (...args: any[]) => mockGetAccount(...args),
    },
  };
});

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: mockActiveAccount,
    addStaticAccount: (...args: any[]) => mockAddStaticAccount(...args),
  }),
}));

vi.mock('@/hooks/useProfile', () => ({
  useProfile: () => ({
    completeXAddressLink: (...args: any[]) => mockCompleteXAddressLink(...args),
  }),
}));

vi.mock('@/utils/xOAuth', () => ({
  isOurOAuthState: () => true,
  getAndClearXOAuthPKCE: (...args: any[]) => mockGetAndClearXOAuthPKCE(...args),
}));

const renderCallback = (ui: ReactElement) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = (node: ReactElement) => (
    <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
  );
  const view = render(wrapper(ui));
  return {
    ...view,
    queryClient,
    rerender: (node: ReactElement) => view.rerender(wrapper(node)),
  };
};

const CALLBACK_ROUTE = (
  <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
    <Routes>
      <Route path="/profile/x/callback" element={<ProfileXCallback />} />
    </Routes>
  </MemoryRouter>
);

describe('ProfileXCallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockActiveAccount = 'ak_other';

    mockGetAndClearXOAuthPKCE.mockReturnValue({
      state: 'superhero_x_state_1',
      codeVerifier: 'verifier',
      address: 'ak_test_1',
      redirectUri: 'http://localhost:5173/profile/x/callback',
    });

    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockImplementation(async () => Response.json({
      message: 'link:ak_test_1:x:superherocom:0',
      nonce: 0,
      value: 'superherocom',
      verification_token: 'token',
    }));

    mockCompleteXAddressLink.mockResolvedValue('th_x');
    // The backend has not indexed the link until a test says so.
    mockGetAccount.mockResolvedValue({ address: 'ak_test_1', links: {} });
    clearConfirmedXLinks();
  });

  afterEach(() => {
    clearConfirmedXLinks();
    getDefaultStore().set(walletInfoAtom, undefined);
    vi.useRealTimers();
  });

  it('consumes PKCE storage only once even if wallet state causes rerender', async () => {
    const view = renderCallback(
      <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
        <Routes>
          <Route path="/profile/x/callback" element={<ProfileXCallback />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    mockActiveAccount = 'ak_test_1';
    view.rerender(
      <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
        <Routes>
          <Route path="/profile/x/callback" element={<ProfileXCallback />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockGetAndClearXOAuthPKCE).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  it('does not exchange the code when PKCE storage is missing', async () => {
    mockGetAndClearXOAuthPKCE.mockReturnValue(null);

    renderCallback(
      <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
        <Routes>
          <Route path="/profile/x/callback" element={<ProfileXCallback />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockGetAndClearXOAuthPKCE).toHaveBeenCalledTimes(1);
    });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockAddStaticAccount).not.toHaveBeenCalled();
    expect(mockCompleteXAddressLink).not.toHaveBeenCalled();
  });

  it('does not offer or initiate signing when the code exchange fails', async () => {
    mockFetch.mockResolvedValueOnce(Response.json({ message: 'Expired code' }, { status: 400 }));
    renderCallback(CALLBACK_ROUTE);

    await screen.findByText(/expired code/i);
    expect(screen.queryByRole('button', { name: /sign in wallet to link/i })).not.toBeInTheDocument();
    expect(mockCompleteXAddressLink).not.toHaveBeenCalled();
    expect(mockNotifySubmitted).not.toHaveBeenCalled();
  });

  it('does not re-add the wallet when the active account already matches', async () => {
    mockActiveAccount = 'ak_test_1';

    renderCallback(
      <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
        <Routes>
          <Route path="/profile/x/callback" element={<ProfileXCallback />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
    expect(mockAddStaticAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['switches the app back to the account that started in the wallet app', undefined, 1],
    ['leaves the app on the account an extension is on', { id: 'w', type: 'extension' }, 0],
  ])('%s', async (_name, session, switches) => {
    getDefaultStore().set(walletInfoAtom, session as never);

    renderCallback(CALLBACK_ROUTE);

    expect(await screen.findByRole('button', { name: /sign in wallet to link/i })).toBeEnabled();
    expect(mockAddStaticAccount).toHaveBeenCalledTimes(switches);
  });

  it('exchanges the code with PKCE and signs only after explicit confirmation', async () => {
    renderCallback(CALLBACK_ROUTE);

    const button = await screen.findByRole('button', { name: /sign in wallet to link/i });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, request] = mockFetch.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/address-links/x/claim');
    expect(request.method).toBe('POST');
    expect(JSON.parse(request.body)).toEqual({
      address: 'ak_test_1',
      x_code: 'abc',
      x_code_verifier: 'verifier',
      x_redirect_uri: 'http://localhost:5173/profile/x/callback',
    });

    // Crucially, the blockchain signing must NOT be auto-triggered — otherwise
    // browsers would block the wallet pop-up.
    expect(mockCompleteXAddressLink).not.toHaveBeenCalled();

    fireEvent.click(button);

    await waitFor(() => {
      expect(mockCompleteXAddressLink).toHaveBeenCalledTimes(1);
    });
  });

  it('goes back to the page that asked for the link once it is signed', async () => {
    mockGetAndClearXOAuthPKCE.mockReturnValue({
      ...mockGetAndClearXOAuthPKCE(), returnTo: '/calendar?day=2027-01-05',
    });
    renderCallback(
      <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
        <Routes>
          <Route path="/profile/x/callback" element={<ProfileXCallback />} />
          <Route path="/calendar" element={<p>The calendar</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const button = await screen.findByRole('button', { name: /sign in wallet to link/i });
    expect(screen.queryByText('The calendar')).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByText('The calendar')).toBeInTheDocument();
  });

  it('re-enables the button so the user can retry after a failure', async () => {
    mockCompleteXAddressLink.mockRejectedValueOnce(new Error('popup blocked'));

    renderCallback(
      <MemoryRouter initialEntries={['/profile/x/callback?code=abc&state=superhero_x_state_1']}>
        <Routes>
          <Route path="/profile/x/callback" element={<ProfileXCallback />} />
        </Routes>
      </MemoryRouter>,
    );

    const button = await screen.findByRole('button', { name: /sign in wallet to link/i });
    fireEvent.click(button);

    // After the failure the button re-enables and offers a retry.
    const retry = await screen.findByRole('button', { name: /try again/i });
    expect(retry).not.toBeDisabled();

    fireEvent.click(retry);

    await waitFor(() => {
      expect(mockCompleteXAddressLink).toHaveBeenCalledTimes(2);
    });
  });

  describe('waiting on the chain', () => {
    it('tracks the link until the backend has it, instead of announcing success', async () => {
      renderCallback(CALLBACK_ROUTE);
      fireEvent.click(await screen.findByRole('button', { name: /sign in wallet to link/i }));

      // Previously the hash was discarded and this page said "X account linked"
      // before the chain had seen anything — the profile then showed nothing.
      await screen.findByText(/confirming on the blockchain/i);
      expect(screen.queryByRole('heading', { name: 'X account linked' })).not.toBeInTheDocument();
      expect(screen.getByText(/takes a while/i)).toBeInTheDocument();
      expect(screen.queryByText(/minutes/i)).not.toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toBeInTheDocument();

      expect(mockNotifySubmitted).toHaveBeenCalledWith({ type: 'link_x' });
      const change = pendingXLinkChange('ak_test_1');
      expect(change).toMatchObject({ kind: 'link', txHash: 'th_x' });
      expect(mockNotifyPending).toHaveBeenCalledWith({ type: 'link_x', startedAt: change!.startedAt });
      expect(mockNotifyConfirmed).not.toHaveBeenCalled();
      // Kept for a reload of any page, not just this one.
      vi.resetModules();
      const { findPendingTransaction } = await import('@/features/pending-transactions/store');
      const stored = findPendingTransaction({ account: 'ak_test_1', kind: 'link_x' });
      expect(stored).toMatchObject({ kind: 'link_x', account: 'ak_test_1', txHash: 'th_x' });
      // Reaching the profile doesn't require waiting here.
      expect(screen.getByRole('button', { name: /go to profile/i })).toBeInTheDocument();
    });

    it('shows linked once the account record has the link, not merely once it is mined', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderCallback(CALLBACK_ROUTE);
      fireEvent.click(await screen.findByRole('button', { name: /sign in wallet to link/i }));
      await screen.findByText(/confirming on the blockchain/i);

      await act(async () => { vi.advanceTimersByTime(X_LINK_CHANGE_POLL_MS * 3); });
      expect(screen.queryByRole('heading', { name: 'X account linked' })).not.toBeInTheDocument();

      mockGetAccount.mockResolvedValue({ address: 'ak_test_1', links: { x: 'superherocom' } });
      await act(async () => { vi.advanceTimersByTime(X_LINK_CHANGE_POLL_MS); });

      expect(await screen.findByRole('heading', { name: 'X account linked' })).toBeInTheDocument();
      expect(pendingXLinkChange('ak_test_1')).toBeNull();
    });

    it('stops showing the wait once the link is given up on', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderCallback(CALLBACK_ROUTE);
      fireEvent.click(await screen.findByRole('button', { name: /sign in wallet to link/i }));
      await screen.findByText(/confirming on the blockchain/i);

      // The backend never shows the link.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(X_LINK_CHANGE_TIMEOUT_MS + X_LINK_CHANGE_POLL_MS);
      });

      expect(await screen.findByText(/taking longer than usual/i)).toBeInTheDocument();
      expect(screen.queryByText(/confirming on the blockchain/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'X account linked' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /go to profile/i })).toBeInTheDocument();
    });

    it('falls back to linked when the backend returns no hash to poll', async () => {
      mockCompleteXAddressLink.mockResolvedValue(undefined);
      // An earlier unlink still waiting: the link replaces it.
      trackXLinkChange('ak_test_1', { kind: 'unlink', txHash: 'th_unlink' }, {
        readLinkedUsername: async () => 'superherocom',
      });
      expect(pendingXLinkChange('ak_test_1')).not.toBeNull();
      renderCallback(CALLBACK_ROUTE);
      fireEvent.click(await screen.findByRole('button', { name: /sign in wallet to link/i }));

      // A spinner with nothing to poll would never resolve.
      await screen.findByRole('heading', { name: 'X account linked' });
      expect(mockNotifyPending).not.toHaveBeenCalled();
      expect(mockNotifyConfirmed).toHaveBeenCalledWith({ type: 'link_x' });
      expect(pendingXLinkChange('ak_test_1')).toBeNull();
    });

    it('puts a failed signature in the top banner as well as on the page', async () => {
      mockCompleteXAddressLink.mockRejectedValueOnce(new Error('User rejected'));
      renderCallback(CALLBACK_ROUTE);
      fireEvent.click(await screen.findByRole('button', { name: /sign in wallet to link/i }));

      await screen.findByText('User rejected');
      expect(mockNotifyError).toHaveBeenCalledWith('User rejected');
      expect(mockNotifyPending).not.toHaveBeenCalled();
      expect(pendingXLinkChange('ak_test_1')).toBeNull();
    });
  });
});
