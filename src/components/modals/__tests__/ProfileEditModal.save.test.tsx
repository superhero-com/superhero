import React, { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { AccountAggregate, ProfileAggregate } from '@/api/backend';
import ProfileEditModal from '../ProfileEditModal';

const ADDRESS = 'ak_owner';
const OWNED = ['firstname12345.chain', 'secondname12345.chain'];

type Links = { bio?: string; site?: string; prefaens?: string };
type Call = { call: string; args: unknown };

// The address-link contract: every signed link or unlink is recorded, and only
// changes what is on chain once its transaction goes through.
const mockChain = {
  links: {} as Links,
  sent: [] as Call[],
  failures: {} as Record<string, Error>,
  holds: {} as Record<string, Promise<void>>,
};

async function mockSign(call: string, args: unknown, apply: () => void) {
  mockChain.sent.push({ call, args });
  await mockChain.holds[call];
  const failure = mockChain.failures[call];
  if (failure) throw failure;
  apply();
}

// The API indexes the chain late: it serves `indexed` until the test says it caught up.
const mockApi = {
  indexed: { address: ADDRESS, links: {} as Links, names: [] as string[] },
  read: () => structuredClone(mockApi.indexed),
};

vi.mock('@/utils/apiRead', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, isTransactionMined: vi.fn().mockResolvedValue(false) };
});

vi.mock('@/config', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, CONFIG: { ...actual.CONFIG, X_OAUTH_CLIENT_ID: '' } };
});

vi.mock('@/api/backend', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    SuperheroApi: {
      ...actual.SuperheroApi,
      getAccount: async () => mockApi.read(),
      getProfile: async () => mockApi.read(),
    },
  };
});

// Stable across renders, like the real hook: the editor's load effect depends on these.
const mockProfileApi = {
  getProfile: async () => mockApi.read(),
  getProfileOnChain: async () => null,
  linkBio: (args: { address: string; bio: string }) => mockSign('linkBio', args, () => {
    mockChain.links.bio = args.bio;
  }),
  unlinkBio: (address: string) => mockSign('unlinkBio', address, () => {
    delete mockChain.links.bio;
  }),
  linkSite: (args: { address: string; site: string }) => mockSign('linkSite', args, () => {
    mockChain.links.site = args.site;
  }),
  unlinkSite: (address: string) => mockSign('unlinkSite', address, () => {
    delete mockChain.links.site;
  }),
  linkPreferredAensName: (args: { address: string; chainName: string }) => mockSign(
    'linkPreferredAensName',
    args,
    () => { mockChain.links.prefaens = args.chainName; },
  ),
  unlinkPreferredAensName: (address: string) => mockSign('unlinkPreferredAensName', address, () => {
    delete mockChain.links.prefaens;
  }),
  unlinkXAccount: () => {},
  canEdit: true,
};
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => mockProfileApi }));

const mockClaimApi = {
  claimSponsoredChainName: () => {},
  claimSelfFundedChainName: () => {},
  claimAddress: ADDRESS,
  canClaim: false,
  checkNameAvailability: () => {},
};
vi.mock('@/hooks/useClaimChainName', () => ({ useClaimChainName: () => mockClaimApi }));

const mockAeSdk: { activeAccount?: string } = { activeAccount: ADDRESS };
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => mockAeSdk }));

const mockOpenedModals: unknown[] = [];
const mockModal = { openModal: (modal: unknown) => { mockOpenedModals.push(modal); } };
vi.mock('@/hooks/useModal', () => ({ useModal: () => mockModal }));

const mockToasts = { items: [] as ReactNode[], listeners: new Set<() => void>() };
const mockToast = {
  push: (node: ReactNode) => {
    mockToasts.items = [...mockToasts.items, node];
    mockToasts.listeners.forEach((listener) => listener());
  },
};
vi.mock('../../ToastProvider', () => ({ useToast: () => mockToast }));

const mockRefresh = () => {};
vi.mock('@/hooks/useRefreshXLinkState', () => ({ useRefreshXLinkState: () => mockRefresh }));
vi.mock('@/@components/Address/AddressAvatarWithChainName', () => ({
  AddressAvatarWithChainName: () => null,
}));

// The shared transaction banner, by stage.
const mockBanner: Array<[string, unknown]> = [];
const mockNotifications = {
  notificationState: { status: 'idle' },
  notifySubmitted: (payload: unknown) => { mockBanner.push(['submitted', payload]); },
  notifyPending: (payload: unknown) => { mockBanner.push(['pending', payload]); },
  notifyPendingTx: () => {},
  notifyConfirmed: (payload: unknown) => { mockBanner.push(['confirmed', payload]); },
  notifyError: (message: unknown) => { mockBanner.push(['error', message]); },
};
vi.mock('@/features/transaction-notification', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, useTransactionNotification: () => mockNotifications };
});

const Toasts = () => {
  const items = useSyncExternalStore(
    (listener) => {
      mockToasts.listeners.add(listener);
      return () => { mockToasts.listeners.delete(listener); };
    },
    () => mockToasts.items,
  );
  // eslint-disable-next-line react/no-array-index-key
  return <ul aria-label="Toasts">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
};

const Host = ({ onClose, onHide, onSaveError }: {
  onClose: (profile?: ProfileAggregate) => void;
  onHide: () => void;
  onSaveError: () => void;
}) => {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Edit profile</button>
      <ProfileEditModal
        open={open}
        address={ADDRESS}
        onClose={(profile) => { onClose(profile); setOpen(false); }}
        onHide={() => { onHide(); setOpen(false); }}
        onSaveError={onSaveError}
      />
      <Toasts />
    </>
  );
};

function openEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn<(profile?: ProfileAggregate) => void>();
  const onHide = vi.fn();
  const onSaveError = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <Provider store={createStore()}>
        <Host onClose={onClose} onHide={onHide} onSaveError={onSaveError} />
      </Provider>
    </QueryClientProvider>,
  );
  return {
    client,
    onClose,
    onHide,
    onSaveError,
    // What the profile page renders.
    cachedAccount: () => client.getQueryData<AccountAggregate>(['AccountsService.getAccount', ADDRESS]),
  };
}

const websiteField = () => screen.getByPlaceholderText('https://yoursite.com');
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const toasts = () => within(screen.getByRole('list', { name: 'Toasts', hidden: true }))
  .queryAllByRole('listitem', { hidden: true })
  .map((item) => item.textContent);

function chooseChainName(name: string) {
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  fireEvent.click(screen.getByRole('option', { name }));
}

function hold(call: string) {
  let release!: () => void;
  mockChain.holds[call] = new Promise((resolve) => { release = resolve; });
  return () => release();
}

describe('saving the profile editor', () => {
  beforeEach(() => {
    mockChain.links = { bio: 'Old bio', prefaens: OWNED[1] };
    mockChain.sent = [];
    mockChain.failures = {};
    mockChain.holds = {};
    mockApi.indexed = { address: ADDRESS, links: { ...mockChain.links }, names: [...OWNED] };
    mockAeSdk.activeAccount = ADDRESS;
    mockProfileApi.canEdit = true;
    mockOpenedModals.length = 0;
    mockBanner.length = 0;
    mockToasts.items = [];
    // Middleware owned-names lookup: fail fast, the editor falls back to the account.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    // jsdom lacks it; Radix Select scrolls the highlighted option into view on open.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('links a new bio and shows it on the profile before the API has indexed it', async () => {
    const editor = openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: '  Building on æternity  ' } });
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent).toEqual([
      { call: 'linkBio', args: { address: ADDRESS, bio: 'Building on æternity' } },
    ]);
    expect(toasts()).toEqual(['Bio linked successfully.']);
    expect(mockBanner.map(([stage]) => stage)).toEqual(['submitted', 'pending', 'confirmed']);
    // The API still returns the old bio; what the profile reads is the saved one.
    expect(mockApi.read().links.bio).toBe('Old bio');
    expect(editor.onClose.mock.calls[0][0]?.profile.bio).toBe('Building on æternity');
    expect(editor.cachedAccount()).toMatchObject({
      bio: 'Building on æternity', links: { bio: 'Building on æternity' },
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('unlinks the bio when it is cleared', async () => {
    const editor = openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: '   ' } });
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent).toEqual([{ call: 'unlinkBio', args: ADDRESS }]);
    expect(mockChain.links.bio).toBeUndefined();
    expect(toasts()).toEqual(['Bio unlinked successfully.']);
    expect(editor.cachedAccount()).toMatchObject({ bio: null, links: { bio: null } });
  });

  it('refuses a website that is not a URL, then links one that is', async () => {
    const editor = openEditor();
    await screen.findByDisplayValue('Old bio');
    fireEvent.change(websiteField(), { target: { value: 'my site' } });
    save();

    const message = 'Website must be a valid URL (including https://) up to 500 characters';
    expect(within(screen.getByRole('dialog')).getByText(message)).toBeInTheDocument();
    expect(mockChain.sent).toEqual([]);

    fireEvent.change(websiteField(), { target: { value: 'https://example.org' } });
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent).toEqual([
      { call: 'linkSite', args: { address: ADDRESS, site: 'https://example.org' } },
    ]);
    expect(toasts()).toEqual([message, 'Website linked successfully.']);
  });

  it('unlinks a website that is cleared', async () => {
    mockChain.links.site = 'https://old.example';
    mockApi.indexed.links.site = 'https://old.example';
    const editor = openEditor();
    await screen.findByDisplayValue('https://old.example');
    fireEvent.change(websiteField(), { target: { value: '' } });
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent).toEqual([{ call: 'unlinkSite', args: ADDRESS }]);
    expect(toasts()).toEqual(['Website unlinked successfully.']);
  });

  it('sends nothing and stays open when nothing changed', async () => {
    const editor = openEditor();
    await screen.findByDisplayValue('Old bio');
    save();

    expect(within(screen.getByRole('dialog')).getByText('Change at least one optional field to update'))
      .toBeInTheDocument();
    expect(mockChain.sent).toEqual([]);
    expect(editor.onClose).not.toHaveBeenCalled();
    expect(editor.onHide).not.toHaveBeenCalled();
  });

  it('links another owned name as the preferred one and shows it right away', async () => {
    const editor = openEditor();
    expect(await screen.findByRole('combobox')).toHaveTextContent(OWNED[1]);
    chooseChainName(OWNED[0]);
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent).toEqual([
      { call: 'linkPreferredAensName', args: { address: ADDRESS, chainName: OWNED[0] } },
    ]);
    expect(toasts()).toEqual(['Preferred name linked successfully.']);
    expect(editor.cachedAccount())
      .toMatchObject({ chain_name: OWNED[0], links: { prefaens: OWNED[0] } });
  });

  it('unlinks the preferred name when None is chosen', async () => {
    const editor = openEditor();
    await screen.findByRole('combobox');
    await screen.findByDisplayValue('Old bio');
    chooseChainName('None');
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent).toEqual([{ call: 'unlinkPreferredAensName', args: ADDRESS }]);
    expect(toasts()).toEqual(['Preferred name unlinked successfully.']);
    expect(editor.cachedAccount()).toMatchObject({ chain_name: null, links: { prefaens: null } });
  });

  it('sends one link per changed field and says the profile was updated', async () => {
    const editor = openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: 'New bio' } });
    fireEvent.change(websiteField(), { target: { value: 'https://example.org' } });
    chooseChainName(OWNED[0]);
    save();

    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(mockChain.sent.map(({ call }) => call))
      .toEqual(['linkBio', 'linkPreferredAensName', 'linkSite']);
    expect(mockChain.links).toEqual({ bio: 'New bio', site: 'https://example.org', prefaens: OWNED[0] });
    expect(toasts()).toEqual(['Profile updated successfully']);
  });

  it.each([
    ['the wallet error', new Error('Transaction rejected in the wallet'), 'Transaction rejected in the wallet'],
    ['a rate limit message', new Error('Superhero API error (429)'), 'Too many requests. Please wait and try again.'],
  ])('reports a link that fails after an earlier one went through, with %s', async (_case, error, message) => {
    mockChain.failures.linkSite = error;
    const editor = openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: 'New bio' } });
    fireEvent.change(websiteField(), { target: { value: 'https://example.org' } });
    save();

    await waitFor(() => expect(editor.onSaveError).toHaveBeenCalledOnce());
    // The bio is already on chain; the failed website is not.
    expect(mockChain.links).toMatchObject({ bio: 'New bio' });
    expect(mockChain.links.site).toBeUndefined();
    expect(toasts()).toEqual([message]);
    expect(mockBanner.at(-1)).toEqual(['error', message]);
    // A failed save is not a cancel: the parent's dismiss routing must not run.
    expect(editor.onClose).not.toHaveBeenCalled();
    expect(editor.cachedAccount()).toBeUndefined();
  });

  it('sends a visitor without a wallet to onboarding instead of saving', async () => {
    mockAeSdk.activeAccount = undefined;
    mockProfileApi.canEdit = false;
    const editor = openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: 'New bio' } });
    save();

    expect(mockOpenedModals).toEqual([{ name: 'onboarding' }]);
    expect(mockChain.sent).toEqual([]);
    expect(editor.onClose).not.toHaveBeenCalled();
  });

  it('does not let another account save the profile', async () => {
    mockAeSdk.activeAccount = 'ak_visitor';
    mockProfileApi.canEdit = false;
    openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: 'New bio' } });

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    save();
    expect(mockChain.sent).toEqual([]);
  });

  it('only hides a dialog reopened and dismissed while its save is still running', async () => {
    const release = hold('linkBio');
    const editor = openEditor();
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: 'New bio' } });
    save();

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(editor.onHide).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    // Reopened, the editor reads the API, which has not seen the first save yet.
    fireEvent.change(await screen.findByDisplayValue('Old bio'), { target: { value: 'Another bio' } });
    // A second Save while the first one runs starts nothing.
    save();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(editor.onHide).toHaveBeenCalledTimes(2);
    expect(editor.onClose).not.toHaveBeenCalled();

    release();
    await waitFor(() => expect(editor.onClose).toHaveBeenCalledOnce());
    expect(editor.onClose.mock.calls[0][0]?.profile.bio).toBe('New bio');
    expect(mockChain.sent).toEqual([
      { call: 'linkBio', args: { address: ADDRESS, bio: 'New bio' } },
    ]);
  });
});
