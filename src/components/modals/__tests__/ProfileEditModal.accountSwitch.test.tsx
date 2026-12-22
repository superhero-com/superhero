/**
 * The app-wide editor has no address of its own: it edits whichever account the wallet is on.
 * The one on a profile page edits the account of that page.
 */
import { useState } from 'react';
import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider, useAtomValue } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { ProfileAggregate } from '@/api/backend';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import ProfileEditModal from '../ProfileEditModal';

const FIRST = 'ak_first';
const SECOND = 'ak_second';
const NAME = 'mynewchainname1';
const BIOS: Record<string, string> = { [FIRST]: 'Bio of the first', [SECOND]: 'Bio of the second' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** Accounts the API answers for only once the test lets it. */
const mockHeld = new Map<string, Promise<void>>();
const hold = (address: string) => {
  const answer = deferred<void>();
  mockHeld.set(address, answer.promise);
  return () => act(async () => answer.resolve());
};
const mockAccount = async (address: string) => {
  await mockHeld.get(address);
  return { address, links: { bio: BIOS[address] } };
};

vi.mock('@/utils/apiRead', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/apiRead')>(),
  isTransactionMined: async () => false,
}));
vi.mock('@/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config')>();
  return { ...actual, CONFIG: { ...actual.CONFIG, X_OAUTH_CLIENT_ID: '' } };
});
vi.mock('@/api/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/backend')>();
  return {
    ...actual,
    SuperheroApi: {
      ...actual.SuperheroApi,
      getAccount: (address: string) => mockAccount(address),
      getProfile: (address: string) => mockAccount(address),
      checkChainNameSponsorship: async (name: string) => ({ name: `${name}.chain`, sponsorable: true }),
    },
  };
});

const mockLinkBio = vi.fn<(args: { address: string; bio: string }) => Promise<void>>();
const mockUnlinkBio = vi.fn<(address: string) => Promise<void>>();
const mockProfileApi = {
  getProfile: (address: string) => mockAccount(address),
  getProfileOnChain: async () => null,
  linkBio: mockLinkBio,
  unlinkBio: mockUnlinkBio,
};
const mockIsOwn = (activeAccount?: string, address = activeAccount) => (
  Boolean(activeAccount) && address === activeAccount
);
vi.mock('@/hooks/useProfile', () => ({
  useProfile: (address?: string) => ({
    ...mockProfileApi, canEdit: mockIsOwn(useAtomValue(activeAccountAtom), address),
  }),
}));

const mockIsAvailable = async () => true;
const mockClaim = vi.fn<(args: { onSubmitted: (status: object) => void }) => Promise<object>>();
vi.mock('@/hooks/useClaimChainName', () => ({
  useClaimChainName: (address?: string) => {
    const activeAccount = useAtomValue(activeAccountAtom);
    return {
      claimSponsoredChainName: mockClaim,
      claimAddress: address || activeAccount,
      canClaim: mockIsOwn(activeAccount, address),
      checkNameAvailability: mockIsAvailable,
    };
  },
}));

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ activeAccount: useAtomValue(activeAccountAtom) }),
}));
vi.mock('@/hooks/useModal', () => ({ useModal: () => ({ openModal: () => {} }) }));
vi.mock('@/@components/Address/AddressAvatarWithChainName', () => ({
  AddressAvatarWithChainName: () => null,
}));

const mockToast = vi.fn();
vi.mock('../../ToastProvider', () => ({ useToast: () => ({ push: mockToast }) }));
const mockTrack = vi.hoisted(() => vi.fn());
vi.mock('@/lib/journey', () => ({ track: mockTrack }));

/** The transaction banner: the last thing it said. */
const mockBanner = vi.fn();
const mockNotifications = {
  notifySubmitted: () => mockBanner('submitted'),
  notifyPending: () => mockBanner('pending'),
  notifyConfirmed: () => mockBanner('confirmed'),
  notifyError: (message: string) => mockBanner(message),
};
vi.mock('@/features/transaction-notification', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/transaction-notification')>(),
  useTransactionNotification: () => mockNotifications,
}));

type HostProps = {
  onClose: (profile?: ProfileAggregate) => void;
  onSaveError: () => void;
  onClaimSuccess: () => void;
};

const Host = ({
  page, onClose, onSaveError, onClaimSuccess,
}: HostProps & { page?: string }) => {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Edit profile</button>
      <ProfileEditModal
        open={open}
        address={page}
        onClose={(profile) => { onClose(profile); setOpen(false); }}
        onHide={() => setOpen(false)}
        onSaveError={onSaveError}
        onClaimSuccess={() => { onClaimSuccess(); setOpen(false); }}
      />
      {/* The app-wide editor stays mounted behind a profile page. */}
      {page ? <ProfileEditModal open={false} onClose={() => {}} /> : null}
    </>
  );
};

/** Opens the editor of the first account: the app-wide one, or the one on its profile page. */
const openEditor = (editor: 'app-wide' | 'page' = 'app-wide') => {
  const store = createStore();
  store.set(activeAccountAtom, FIRST);
  const client = new QueryClient();
  const callbacks = {
    onClose: vi.fn<HostProps['onClose']>(),
    onSaveError: vi.fn(),
    onClaimSuccess: vi.fn(),
  };
  const ui = (page?: string) => (
    <QueryClientProvider client={client}>
      <Provider store={store}><Host page={page} {...callbacks} /></Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(ui(editor === 'page' ? FIRST : undefined));
  const switchWallet = (address?: string) => act(() => store.set(activeAccountAtom, address));
  return {
    ...callbacks,
    switchWallet,
    switchTo: editor === 'page' ? (address: string) => rerender(ui(address)) : switchWallet,
  };
};

const bioField = () => screen.getByPlaceholderText('Tell the world about yourself…');
const typeBio = (value: string) => fireEvent.change(bioField(), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const reopen = async (address: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
  await screen.findByDisplayValue(BIOS[address]);
};

beforeEach(() => {
  mockHeld.clear();
  mockLinkBio.mockResolvedValue();
  mockUnlinkBio.mockResolvedValue();
  // The middleware's list of owned names: the editor falls back to the account.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
});

describe('switching accounts with the profile editor open', () => {
  it.each(['app-wide', 'page'] as const)('does not carry the draft of one account over to the other in the %s editor', async (editor) => {
    const { switchTo } = openEditor(editor);
    await screen.findByDisplayValue(BIOS[FIRST]);
    typeBio('Draft of the first');
    const release = hold(SECOND);
    switchTo(SECOND);

    expect(bioField()).toHaveValue('');
    save();
    await release();

    expect(await screen.findByDisplayValue(BIOS[SECOND])).toBeInTheDocument();
    expect(mockLinkBio).not.toHaveBeenCalled();
    expect(mockUnlinkBio).not.toHaveBeenCalled();
  });

  it('keeps showing the new account when the old one answers late', async () => {
    const release = hold(FIRST);
    const { switchTo } = openEditor();
    switchTo(SECOND);
    await screen.findByDisplayValue(BIOS[SECOND]);

    await release();

    expect(bioField()).toHaveValue(BIOS[SECOND]);
  });

  it('counts the editor as opened once', async () => {
    const { switchTo } = openEditor();
    switchTo(SECOND);
    await screen.findByDisplayValue(BIOS[SECOND]);

    expect(mockTrack.mock.calls).toEqual([['profile_edit_open']]);
  });
});

describe('switching accounts while a save runs', () => {
  const startSave = async (editor?: 'app-wide' | 'page') => {
    const link = deferred<void>();
    mockLinkBio.mockReturnValueOnce(link.promise);
    const opened = openEditor(editor);
    await screen.findByDisplayValue(BIOS[FIRST]);
    typeBio('New bio');
    save();
    return { ...opened, link };
  };

  it('reports that it was saved and leaves the editor of the other account alone', async () => {
    const { link, onClose, switchTo } = await startSave();
    switchTo(SECOND);
    await reopen(SECOND);
    typeBio('Draft of the second');
    link.resolve();

    await waitFor(() => expect(mockBanner).toHaveBeenLastCalledWith('confirmed'));
    expect(mockLinkBio).toHaveBeenCalledExactlyOnceWith({ address: FIRST, bio: 'New bio' });
    expect(onClose).not.toHaveBeenCalled();
    expect(bioField()).toHaveValue('Draft of the second');
  });

  it('still reports why it failed', async () => {
    const {
      link, onClose, onSaveError, switchTo,
    } = await startSave();
    switchTo(SECOND);
    link.reject(new Error('Operation rejected by user'));

    await waitFor(() => expect(onSaveError).toHaveBeenCalledOnce());
    expect(mockBanner).toHaveBeenLastCalledWith('Operation rejected by user');
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['app-wide', 'page'] as const)('starts no second save after switching back in the %s editor', async (editor) => {
    const { link, onClose, switchTo } = await startSave(editor);
    switchTo(SECOND);
    switchTo(FIRST);
    await reopen(FIRST);
    typeBio('Another bio');
    save();

    expect(mockLinkBio).toHaveBeenCalledExactlyOnceWith({ address: FIRST, bio: 'New bio' });

    link.resolve();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onClose.mock.calls[0][0]).toMatchObject({ address: FIRST, profile: { bio: 'New bio' } });
  });

  it('lets the other account save meanwhile', async () => {
    const { link, onClose, switchTo } = await startSave();
    switchTo(SECOND);
    await reopen(SECOND);
    typeBio('New bio of the second');
    save();

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onClose.mock.calls[0][0]).toMatchObject({ address: SECOND });
    expect(mockLinkBio).toHaveBeenLastCalledWith({ address: SECOND, bio: 'New bio of the second' });

    link.resolve();
    await waitFor(() => expect(mockBanner.mock.calls.filter(([said]) => said === 'confirmed')).toHaveLength(2));
  });
});

describe('switching accounts while a name claim runs', () => {
  const claimButton = () => screen.findByRole('button', { name: 'Claim' });
  const typeName = () => fireEvent.change(
    screen.getByPlaceholderText('myuniquename123'),
    { target: { value: NAME } },
  );
  const startClaim = async (editor?: 'app-wide' | 'page') => {
    const claim = deferred<object>();
    mockClaim.mockImplementation(({ onSubmitted }) => {
      queueMicrotask(() => onSubmitted({ status: 'preclaim' }));
      return claim.promise;
    });
    const opened = openEditor(editor);
    await screen.findByDisplayValue(BIOS[FIRST]);
    typeName();
    fireEvent.click(await claimButton());
    await screen.findByRole('status');
    return { ...opened, claim };
  };

  it('reports the claimed name and leaves the editor of the other account alone', async () => {
    const { claim, onClaimSuccess, switchTo } = await startClaim();
    switchTo(SECOND);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await screen.findByDisplayValue(BIOS[SECOND]);
    typeBio('Draft of the second');
    claim.resolve({ status: 'completed', name: `${NAME}.chain` });

    await waitFor(() => expect(mockBanner).toHaveBeenLastCalledWith('confirmed'));
    expect(onClaimSuccess).not.toHaveBeenCalled();
    expect(bioField()).toHaveValue('Draft of the second');
    // It is not the new account's name to pick.
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('still reports why it failed', async () => {
    const { claim, switchTo } = await startClaim();
    switchTo(SECOND);
    claim.reject(new Error('Operation rejected by user'));

    await waitFor(() => expect(mockBanner)
      .toHaveBeenLastCalledWith('You declined the request in your wallet. Please try again.'));
  });

  it.each([
    ['the wallet switched back', 'app-wide', [SECOND, FIRST]],
    ['the wallet only dropped out', 'app-wide', [undefined, FIRST]],
    // Behind the page, the closed app-wide editor starts over for each of these accounts.
    ['the wallet switched back on a profile page', 'page', [SECOND, FIRST]],
  ] as const)('keeps a second claim blocked when %s', async (_case, editor, accounts) => {
    const { claim, onClaimSuccess, switchWallet } = await startClaim(editor);
    accounts.forEach(switchWallet);
    await screen.findByDisplayValue(BIOS[FIRST]);
    typeName();

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(await claimButton()).toBeDisabled();

    claim.resolve({ status: 'completed', name: `${NAME}.chain` });
    await waitFor(() => expect(onClaimSuccess).toHaveBeenCalledOnce());
  });

  it('keeps a second claim blocked after another profile page was open', async () => {
    const { switchTo } = await startClaim('page');
    switchTo(SECOND);
    switchTo(FIRST);
    await screen.findByDisplayValue(BIOS[FIRST]);
    typeName();

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(await claimButton()).toBeDisabled();
  });
});
