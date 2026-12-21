import {
  fireEvent, render, screen, waitFor, cleanup, act,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { ImageRole } from './api';
import { ProfileImageProvider, useImageActions } from './ProfileImageProvider';
import { ProfileImageButton } from './ProfileImageButton';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  sign: vi.fn(),
  upload: vi.fn(),
  wallet: {
    activeAccount: 'ak_alice', current: { current: 'ak_alice' }, signAddressLink: vi.fn(), authenticate: vi.fn(),
  },
  notifications: {
    notifySubmitted: vi.fn(),
    notifyPending: vi.fn(),
    notifyConfirmed: vi.fn(),
    notifyError: vi.fn(),
  },
}));
vi.mock('./api', async (original) => ({ ...await original<typeof import('./api')>(), imageRequest: mocks.request }));
vi.mock('./direct-upload', () => ({ uploadProfileImage: mocks.upload }));
vi.mock('./useImageSession', () => ({ useImageSession: () => mocks.wallet }));
vi.mock('./useProfileImages', () => ({ useImageConfig: () => ({ data: { enabled: true } }) }));
vi.mock('@/utils/signLinkMessage', () => ({ signAndVerifyAddressLink: mocks.sign }));
vi.mock('@/features/transaction-notification', () => ({ TxPayloadType: { UpdateProfile: 'update_profile' }, useTransactionNotification: () => mocks.notifications }));
vi.mock('@/config', () => ({ CONFIG: { NETWORK: 'ae_uat' }, API_BASE_URL: 'https://profiles.example' }));

const cid = `bafy${'a'.repeat(55)}`;
const id = '11111111-1111-4111-8111-111111111111';
const invalidRequest = 'This link request was not signed because it was unexpected.';
const Controls = ({ role }: { role?: ImageRole }) => {
  const actions = useImageActions();
  return (
    <>
      <ProfileImageButton imageRole="avatar" />
      <ProfileImageButton imageRole="cover" />
      <button type="button" onClick={() => { actions.change(role ?? 'avatar', new Blob(['test'])).catch(() => {}); }}>Save</button>
      <button type="button" onClick={() => { actions.change(role ?? 'cover', null).catch(() => {}); }}>Remove</button>
      <button type="button" onClick={() => { actions.resume(); }}>Resume</button>
      <p data-testid="pending">{actions.pending?.id}</p>
      <p role="status">{actions.message}</p>
      <p role="alert">{actions.error}</p>
    </>
  );
};
function mount(role?: ImageRole) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const mounted = render(
    <QueryClientProvider client={client}>
      <ProfileImageProvider>
        <Controls role={role} />
      </ProfileImageProvider>
    </QueryClientProvider>,
  );
  return { client, ...mounted };
}
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); mocks.wallet.activeAccount = 'ak_alice'; mocks.wallet.current.current = 'ak_alice';
  mocks.wallet.authenticate.mockResolvedValue({ token: 'session', address: 'ak_alice', expiresAt: Date.now() + 300000 });
  mocks.sign.mockResolvedValue('signature');
  mocks.upload.mockResolvedValue(cid);
  mocks.request.mockImplementation(async (path: string) => {
    if (path === '/claim') return { id, nonce: 4 };
    return {
      id, role: 'avatar', cid, status: 'submitted',
    };
  });
});
afterEach(cleanup);

describe.each(['avatar', 'cover'] as const)('%s image claims', (role) => {
  describe.each([
    { action: 'link', button: 'Save', uploadCid: cid },
    { action: 'unlink', button: 'Remove', uploadCid: null },
  ])('$action', ({ action, button, uploadCid }) => {
    const value = `ipfs_superhero_images_${cid}`;
    const message = uploadCid ? `link:ak_alice:${role}:${value}:4` : `unlink:ak_alice:${role}:4`;

    it.each([
      ['matching', { message }],
      ['omitted', {}],
    ])('signs the local intent when the server message is %s', async (_, claimMessage) => {
      mocks.request.mockImplementation(async (path: string) => (path === '/claim'
        ? { id, nonce: 4, ...claimMessage }
        : {
          id, role, cid: uploadCid, status: 'submitted',
        }));
      mount(role);
      fireEvent.click(screen.getByRole('button', { name: button }));

      await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('/submit', { id, signature: 'signature' }, 'session', expect.any(AbortSignal)));
      expect(mocks.request).toHaveBeenCalledWith('/claim', { role, cid: uploadCid }, 'session', expect.any(AbortSignal));
      expect(mocks.sign).toHaveBeenCalledExactlyOnceWith('ak_alice', mocks.wallet.signAddressLink, {
        action, principal: 'ak_alice', provider: role, nonce: 4, ...(uploadCid ? { value } : {}),
      });
      expect(mocks.upload).toHaveBeenCalledTimes(uploadCid ? 1 : 0);
    });

    it('rejects a conflicting server message before signing or recording the change', async () => {
      mocks.request.mockResolvedValue({ id, nonce: 4, message: message.replace('ak_alice', 'ak_bob') });
      mount(role);
      fireEvent.click(screen.getByRole('button', { name: button }));

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(invalidRequest));
      expect(mocks.request).toHaveBeenCalledExactlyOnceWith('/claim', { role, cid: uploadCid }, 'session', expect.any(AbortSignal));
      expect(mocks.sign).not.toHaveBeenCalled();
      expect(mocks.notifications.notifySubmitted).not.toHaveBeenCalled();
      expect(mocks.notifications.notifyPending).not.toHaveBeenCalled();
      expect(screen.getByTestId('pending')).toBeEmptyDOMElement();
      expect(localStorage.length).toBe(0);
    });
  });
});

describe('recoverable profile changes', () => {
  it('leaves the current image alone when the wallet rejects the link signature', async () => {
    mocks.sign.mockRejectedValue(new Error('Wallet declined'));
    mount(); fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Wallet declined'));
    expect(mocks.request.mock.calls.some(([path]) => path === '/submit')).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(screen.getByTestId('pending').textContent).toBe('');
  });
  it('keeps a journal ID after a lost submission response and never creates a replacement', async () => {
    const base = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string) => { if (path === '/submit') throw new Error('Timeout'); return base(path); });
    mount(); fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByTestId('pending').textContent).toBe(id));
    expect(JSON.parse(localStorage.getItem('profile-image-write:ae_uat:ak_alice')!).id).toBe(id);
    fireEvent.click(screen.getByText('Save'));
    expect(mocks.request.mock.calls.filter(([path]) => path === '/claim')).toHaveLength(1);
    expect(mocks.notifications.notifyConfirmed).not.toHaveBeenCalled();
  });
  it('clears the operation only after authoritative confirmation', async () => {
    const { client } = mount(); fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByTestId('pending').textContent).toBe(id));
    const queryKey = ['profile-image-write', 'profile-image-write:ae_uat:ak_alice', id];
    // Let the initial status request settle before the API confirms the change.
    // Writing directly into the cache races that in-flight submitted response.
    await waitFor(() => expect(client.getQueryState(queryKey)).toMatchObject({
      status: 'success', fetchStatus: 'idle',
    }));
    mocks.request.mockResolvedValue({
      id, role: 'avatar', cid, status: 'confirmed',
    });
    fireEvent.click(screen.getByText('Resume'));
    await waitFor(() => expect(screen.getByTestId('pending').textContent).toBe(''));
    expect(localStorage.length).toBe(0);
    expect(mocks.notifications.notifyConfirmed).toHaveBeenCalledOnce();
    expect(mocks.sign).toHaveBeenCalledWith('ak_alice', mocks.wallet.signAddressLink, {
      action: 'link', principal: 'ak_alice', provider: 'avatar', value: `ipfs_superhero_images_${cid}`, nonce: 4,
    });
  });
  it('recovers a completed cover after reload without authentication or another write', async () => {
    localStorage.setItem('profile-image-write:ae_uat:ak_alice', JSON.stringify({ id, role: 'cover' }));
    mocks.request.mockResolvedValue({ id, role: 'cover', status: 'confirmed' });
    mount();
    await waitFor(() => expect(mocks.notifications.notifyConfirmed).toHaveBeenCalledOnce());
    expect(screen.getByTestId('pending').textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Change avatar' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Change cover' })).toBeEnabled();
    expect(localStorage.getItem('profile-image-write:ae_uat:ak_alice')).toBeNull();
    expect(mocks.request).toHaveBeenCalledWith(`/writes/${id}/status?address=ak_alice`, undefined, undefined, expect.any(AbortSignal));
    expect(mocks.wallet.authenticate).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it('retains a pending operation through a network failure and retries without a wallet prompt', async () => {
    localStorage.setItem('profile-image-write:ae_uat:ak_alice', JSON.stringify({ id, role: 'avatar' }));
    mocks.request.mockRejectedValue(new Error('Offline'));
    mount();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not check'));
    expect(screen.getByTestId('pending')).toHaveTextContent(id);
    expect(screen.getByRole('button', { name: 'Change avatar' })).toBeDisabled();
    expect(localStorage.getItem('profile-image-write:ae_uat:ak_alice')).not.toBeNull();
    mocks.request.mockResolvedValue({ id, role: 'avatar', status: 'confirmed' });
    fireEvent.click(screen.getByText('Resume'));
    await waitFor(() => expect(mocks.notifications.notifyConfirmed).toHaveBeenCalledOnce());
    expect(localStorage.getItem('profile-image-write:ae_uat:ak_alice')).toBeNull();
    expect(mocks.wallet.authenticate).not.toHaveBeenCalled();
  });
  it('unlocks a failed operation after reload and shows the failure', async () => {
    localStorage.setItem('profile-image-write:ae_uat:ak_alice', JSON.stringify({ id, role: 'avatar' }));
    mocks.request.mockResolvedValue({ id, role: 'avatar', status: 'failed' });
    mount();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('The image change failed'));
    expect(localStorage.getItem('profile-image-write:ae_uat:ak_alice')).toBeNull();
    expect(mocks.notifications.notifyConfirmed).not.toHaveBeenCalled();
  });
  it('does not clear another wallet’s operation when an earlier status request finishes', async () => {
    const otherId = '22222222-2222-4222-8222-222222222222';
    const aliceKey = 'profile-image-write:ae_uat:ak_alice';
    const bobKey = 'profile-image-write:ae_uat:ak_bob';
    localStorage.setItem(aliceKey, JSON.stringify({ id, role: 'avatar' }));
    localStorage.setItem(bobKey, JSON.stringify({ id: otherId, role: 'cover' }));
    let finish!: (value: unknown) => void;
    mocks.request.mockImplementation((path: string) => (path.includes('ak_alice')
      ? new Promise((resolve) => { finish = resolve; })
      : Promise.resolve({ id: otherId, role: 'cover', status: 'submitted' })));
    const { client, rerender } = mount();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
    mocks.wallet.activeAccount = 'ak_bob'; mocks.wallet.current.current = 'ak_bob';
    rerender(
      <QueryClientProvider client={client}>
        <ProfileImageProvider>
          <Controls />
        </ProfileImageProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('pending')).toHaveTextContent(otherId));
    finish({ id, role: 'avatar', status: 'confirmed' });
    await waitFor(() => expect(screen.getByTestId('pending')).toHaveTextContent(otherId));
    expect(localStorage.getItem(aliceKey)).not.toBeNull();
    expect(localStorage.getItem(bobKey)).not.toBeNull();
    expect(mocks.notifications.notifyConfirmed).not.toHaveBeenCalled();
  });
  it.each(['/claim', '/submit'])('discards a delayed %s response after the active wallet changes', async (stage) => {
    let finish!: (value: unknown) => void;
    const original = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation((path: string) => (path === stage
      ? new Promise((resolve) => { finish = resolve; })
      : original(path)));
    const { client, rerender } = mount();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    mocks.wallet.activeAccount = 'ak_bob';
    mocks.wallet.current.current = 'ak_bob';
    rerender(
      <QueryClientProvider client={client}>
        <ProfileImageProvider>
          <Controls />
        </ProfileImageProvider>
      </QueryClientProvider>,
    );
    const signatureCount = mocks.sign.mock.calls.length;
    const pendingCount = mocks.notifications.notifyPending.mock.calls.length;
    await act(async () => {
      finish(await original(stage));
    });
    expect(mocks.sign).toHaveBeenCalledTimes(signatureCount);
    expect(mocks.notifications.notifyPending).toHaveBeenCalledTimes(pendingCount);
    expect(mocks.notifications.notifyError).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
    expect(screen.getByTestId('pending')).toBeEmptyDOMElement();
    expect(localStorage.getItem('profile-image-write:ae_uat:ak_bob')).toBeNull();
    expect(!!localStorage.getItem('profile-image-write:ae_uat:ak_alice')).toBe(stage === '/submit');
  });
  it('refuses a claim nonce the contract could not verify before announcing or signing the change', async () => {
    const base = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (path: string) => (path === '/claim' ? { id, nonce: -1 } : base(path)));
    mount(); fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(invalidRequest));
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.notifications.notifySubmitted).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});
