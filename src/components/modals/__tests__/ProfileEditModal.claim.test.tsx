import { Buffer } from 'node:buffer';
import React, { useSyncExternalStore, type ReactNode } from 'react';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { ChainNameClaimStatusResponse } from '@/api/backend';
import ProfileEditModal from '../ProfileEditModal';

const ADDRESS = 'ak_owner';
const NAME = 'mynewchainname1';
const TAKEN = 'takenchainname1';

type Claim = { path: 'sponsored' | 'self-funded'; name: string };

// AENS as the editor sees it: names already registered, and the claims sent for new ones.
const mockAens = {
  registered: new Set<string>(),
  claims: [] as Claim[],
  // The sponsor's queue: a sponsored claim settles when the test finishes it.
  finishSponsored: undefined as undefined | (() => void),
  selfFundedFailure: undefined as undefined | Error,
};
const mockCheckAvailability = vi.fn<(name: string) => Promise<boolean>>();
const mockCheckSponsorship = vi.fn<(name: string) => Promise<unknown>>();
const mockLinks: Array<{ call: string; args: unknown }> = [];

vi.mock('@/utils/apiRead', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, isTransactionMined: vi.fn().mockResolvedValue(false) };
});

vi.mock('@/config', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, CONFIG: { ...actual.CONFIG, X_OAUTH_CLIENT_ID: '' } };
});

const mockAccount = () => ({ address: ADDRESS, links: { bio: 'Hello' } });

vi.mock('@/api/backend', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    SuperheroApi: {
      ...actual.SuperheroApi,
      getAccount: async () => mockAccount(),
      getProfile: async () => mockAccount(),
      checkChainNameSponsorship: (name: string) => mockCheckSponsorship(name),
    },
  };
});

const mockProfileApi = {
  getProfile: async () => mockAccount(),
  getProfileOnChain: async () => null,
  linkBio: () => {},
  unlinkBio: () => {},
  linkSite: () => {},
  unlinkSite: () => {},
  linkPreferredAensName: async (args: unknown) => { mockLinks.push({ call: 'linkPreferredAensName', args }); },
  unlinkPreferredAensName: () => {},
  unlinkXAccount: () => {},
  canEdit: true,
};
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => mockProfileApi }));

const mockClaimApi = {
  claimSponsoredChainName: ({ name, onSubmitted, onStatusChange }: {
    name: string;
    onSubmitted?: (status: ChainNameClaimStatusResponse) => void;
    onStatusChange?: (status: ChainNameClaimStatusResponse) => void;
  }) => {
    mockAens.claims.push({ path: 'sponsored', name });
    return new Promise<ChainNameClaimStatusResponse>((resolve) => {
      queueMicrotask(() => onSubmitted?.({ status: 'preclaim', preclaim_tx_hash: 'th_preclaim' }));
      mockAens.finishSponsored = () => {
        onStatusChange?.({ status: 'claim', claim_tx_hash: 'th_claim' });
        mockAens.registered.add(name);
        resolve({ status: 'completed', name: `${name}.chain` });
      };
    });
  },
  claimSelfFundedChainName: async ({ name, onSignatureRequest, onProcessing }: {
    name: string;
    onSignatureRequest?: () => void;
    onProcessing?: () => void;
  }) => {
    mockAens.claims.push({ path: 'self-funded', name });
    onSignatureRequest?.();
    if (mockAens.selfFundedFailure) throw mockAens.selfFundedFailure;
    onProcessing?.();
    mockAens.registered.add(name);
    return { name: `${name}.chain` };
  },
  claimAddress: ADDRESS,
  canClaim: true,
  checkNameAvailability: (name: string) => mockCheckAvailability(name),
};
vi.mock('@/hooks/useClaimChainName', () => ({ useClaimChainName: () => mockClaimApi }));

const mockAeSdk = { activeAccount: ADDRESS };
vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => mockAeSdk }));
const mockModal = { openModal: () => {} };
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

const mockNotifications = {
  notificationState: { status: 'idle' },
  notifySubmitted: () => {},
  notifyPending: () => {},
  notifyPendingTx: () => {},
  notifyConfirmed: () => {},
  notifyError: () => {},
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

async function openEditor() {
  const onClaimSuccess = vi.fn();
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Provider store={createStore()}>
        <ProfileEditModal
          open
          address={ADDRESS}
          onClose={onClose}
          onHide={() => {}}
          onClaimSuccess={onClaimSuccess}
        />
        <Toasts />
      </Provider>
    </QueryClientProvider>,
  );
  await screen.findByDisplayValue('Hello');
  return { onClaimSuccess, onClose };
}

const dialog = () => within(screen.getByRole('dialog'));
const toasts = () => within(screen.getByRole('list', { name: 'Toasts', hidden: true }))
  .queryAllByRole('listitem', { hidden: true })
  .map((item) => item.textContent);

/** Types `name` and waits for the availability and sponsorship checks to settle. */
async function typeName(name: string) {
  fireEvent.change(screen.getByPlaceholderText('myuniquename123'), { target: { value: name } });
  return screen.findByRole('button', { name: 'Claim' });
}

describe('claiming a .chain name from the profile editor', () => {
  beforeEach(() => {
    mockAens.registered = new Set([TAKEN]);
    mockAens.claims = [];
    mockAens.finishSponsored = undefined;
    mockAens.selfFundedFailure = undefined;
    mockLinks.length = 0;
    mockToasts.items = [];
    mockCheckAvailability.mockImplementation(async (name) => !mockAens.registered.has(name));
    mockCheckSponsorship.mockImplementation(async (name) => ({
      name: `${name}.chain`,
      sponsorable: true,
      sponsor_configured: true,
      sponsor_balance_aettos: '1000000000000000000',
      required_balance_aettos: '100000000000000000',
      reason: null,
    }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('claims a sponsored name for free, then saves it as the preferred name', async () => {
    const { onClaimSuccess, onClose } = await openEditor();
    const claim = await typeName(NAME);
    expect(dialog().getByText('Free')).toBeInTheDocument();
    expect(dialog().getByText('Available')).toBeInTheDocument();

    fireEvent.click(claim);

    expect(await dialog().findByRole('status')).toHaveTextContent('Registering your name on chain.');
    // A second claim can't start while the sponsor is still registering this one.
    expect(dialog().getByRole('button', { name: 'Claim' })).toBeDisabled();
    expect(mockAens.claims).toEqual([{ path: 'sponsored', name: NAME }]);

    mockAens.finishSponsored!();

    expect(await screen.findByRole('combobox')).toHaveTextContent(`${NAME}.chain`);
    expect(toasts()).toEqual(['.chain name claimed successfully.']);
    expect(onClaimSuccess).toHaveBeenCalledOnce();
    expect(screen.queryByPlaceholderText('myuniquename123')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mockLinks).toEqual([
      { call: 'linkPreferredAensName', args: { address: ADDRESS, chainName: `${NAME}.chain` } },
    ]);
  });

  it('shows the price of a name the sponsor cannot fund and claims it from the wallet', async () => {
    // The price is built with the SDK, whose RLP check rejects jsdom's Uint8Array realm.
    vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
    mockCheckSponsorship.mockImplementation(async (name) => ({
      name: `${name}.chain`,
      sponsorable: false,
      sponsor_configured: true,
      sponsor_balance_aettos: '0',
      required_balance_aettos: '100000000000000000',
      reason: 'insufficient sponsor balance',
    }));
    const { onClaimSuccess } = await openEditor();
    const claim = await typeName(NAME);
    // AENS charges 0.6765 AE for a 15-character name; the two transaction fees round away.
    expect(dialog().getByText('≈ 0.6765 AE')).toBeInTheDocument();
    expect(dialog().queryByText('Free')).not.toBeInTheDocument();

    fireEvent.click(claim);

    expect(await screen.findByRole('combobox')).toHaveTextContent(`${NAME}.chain`);
    expect(mockAens.claims).toEqual([{ path: 'self-funded', name: NAME }]);
    expect(toasts()).toEqual(['.chain name claimed successfully.']);
    expect(onClaimSuccess).toHaveBeenCalledOnce();
  });

  it('keeps the name claimable when the wallet declines paying for it', async () => {
    mockCheckSponsorship.mockImplementation(async (name) => ({
      name: `${name}.chain`, sponsorable: false, sponsor_configured: true,
    }));
    mockAens.selfFundedFailure = new Error('Operation rejected by user');
    const { onClaimSuccess } = await openEditor();
    fireEvent.click(await typeName(NAME));

    const message = 'You declined the request in your wallet. Please try again.';
    expect(await dialog().findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(dialog().getByRole('button', { name: 'Claim' })).toBeEnabled());
    expect(mockAens.registered.has(NAME)).toBe(false);
    expect(onClaimSuccess).not.toHaveBeenCalled();
  });

  it.each([
    ['fails', () => Promise.reject(new Error('Bad gateway'))],
    ['answers nothing', () => Promise.resolve(null)],
    ['answers without saying who pays', () => Promise.resolve({ name: `${NAME}.chain` })],
  ])('sends no claim when the sponsorship check %s', async (_case, answer) => {
    mockCheckSponsorship.mockImplementation(answer);
    await openEditor();
    const claim = await typeName(NAME);
    await waitFor(() => expect(claim).toBeEnabled());

    fireEvent.click(claim);

    expect(await dialog().findByText("Couldn't check name sponsorship right now. Please try again."))
      .toBeInTheDocument();
    expect(mockAens.claims).toEqual([]);
  });

  it('refuses a name that is already registered', async () => {
    await openEditor();
    const claim = await typeName(TAKEN);

    expect(dialog().getByText('That .chain name is already taken. Try another one.')).toBeInTheDocument();
    expect(claim).toBeDisabled();
    expect(mockAens.claims).toEqual([]);
  });

  it('checks availability again on Claim when the earlier check failed, and stops if the name is taken', async () => {
    mockCheckAvailability.mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(false);
    await openEditor();
    fireEvent.click(await typeName(NAME));

    expect(await dialog().findByText('That .chain name is already taken. Try another one.'))
      .toBeInTheDocument();
    expect(mockCheckAvailability).toHaveBeenCalledTimes(2);
    expect(mockAens.claims).toEqual([]);
  });

  it('sends no claim when availability cannot be checked at Claim time', async () => {
    mockCheckAvailability.mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('Unable to verify chain name availability right now'));
    await openEditor();
    fireEvent.click(await typeName(NAME));

    expect(await dialog().findByText('Sponsored .chain claiming is temporarily unavailable. Please try again later.'))
      .toBeInTheDocument();
    expect(mockAens.claims).toEqual([]);
    await waitFor(() => expect(dialog().getByRole('button', { name: 'Claim' })).toBeEnabled());
  });
});
