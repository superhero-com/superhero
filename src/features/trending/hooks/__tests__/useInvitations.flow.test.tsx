import type { ReactNode } from 'react';
import { MemoryAccount, Node } from '@aeternity/aepp-sdk';
import {
  act, fireEvent, render, renderHook, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, useAtomValue } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { middlewareResponse } from '@/__tests__/helpers/fakeMiddleware';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { createSigningSdk, requestSignature } from '@/__tests__/helpers/signingSdk';
import { OpenAPI } from '@/api/generated';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { INVITATIONS_CONTRACT } from '@/utils/constants';
import { AccountChangedError } from '@/utils/pinSigner';
import CollectInvitationLinkCard from '../../components/Invitation/CollectInvitationLinkCard';
import { useInvitations } from '../useInvitations';

const INVITER = 'ak_inviter';
const FRIEND = 'ak_friend';
const API = 'https://api.test';
const MIDDLEWARE = 'https://mdw.test/mdw';
const FEE_COVER = 10n ** 15n;

/**
 * The affiliation treasury contract, refusing what the chain refuses. INVITER sent every invite.
 */
const treasury = vi.hoisted(() => ({
  /** The amount each invitee can claim. */
  registered: new Map<string, bigint>(),
  redeemed: new Set<string>(),
  revoked: [] as string[],
  registerInvitationCode: vi.fn(),
  revokeInvitationCode: vi.fn(),
  getInvitationCode: vi.fn(),
  redeemInvitationCode: vi.fn(),
}));

vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bctsl-sdk')>()),
  // Each contract signs with its own sdk: the invite card may set up another one to read with
  // while a revoke is still running.
  initCommunityFactory: vi.fn(async (sdk: unknown) => ({
    affiliationTreasury: async () => ({ ...treasury, sdk }),
  })),
}));
// The signed-in account is all this hook reads from useAccount, which also loads balances.
vi.mock('@/hooks/useAccount', () => ({
  useAccount: () => ({ activeAccount: useAtomValue(activeAccountAtom) }),
}));
// The invite card's price, avatar and wallet button load data of their own.
vi.mock('@/features/shared/components/LivePriceFormatter', () => ({ default: () => null }));
vi.mock('@/@components/Address/AddressAvatarWithChainName', () => ({
  AddressAvatarWithChainName: () => null,
}));
vi.mock('@/components/ConnectWalletButton', () => ({ ConnectWalletButton: () => null }));

type MiddlewareTx = { hash: string; micro_time: number; tx: Record<string, unknown> };
type ClaimRow = {
  receiver_address: string;
  claimed: boolean;
  claimer_address?: string;
  claimed_at?: string;
  claim_tx_hash?: string;
};

let middlewarePages: MiddlewareTx[][];
let claimPages: ClaimRow[][];
let middlewareDown: boolean;
const requests: string[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

function serveNetwork(input: RequestInfo | URL) {
  const url = new URL(String(input));
  requests.push(url.href);
  if (url.href.startsWith(`${API}/api/factory`)) return json({ address: 'ct_factory' });
  if (url.href.startsWith(`${API}/api/invitations`)) {
    const page = Number(url.searchParams.get('page'));
    return json({ items: claimPages[page - 1] ?? [], meta: { totalPages: claimPages.length } });
  }
  if (url.href.startsWith(`${MIDDLEWARE}/v3/transactions`)) {
    if (middlewareDown) return middlewareResponse({ error: 'unavailable' }, url.href, 503);
    const page = Number(url.searchParams.get('cursor') ?? 0);
    const next = page + 1 < middlewarePages.length
      ? `/v3/transactions?contract=${INVITATIONS_CONTRACT}&caller_id=${INVITER}&cursor=${page + 1}`
      : null;
    return middlewareResponse({ data: middlewarePages[page] ?? [], next }, url.href);
  }
  throw new Error(`unexpected request ${url.href}`);
}

const registerTx = (hash: string, invitees: string[], amountAettos: bigint): MiddlewareTx => ({
  hash,
  micro_time: Date.UTC(2026, 11, 1),
  tx: {
    function: 'register_invitation_code',
    arguments: [
      { type: 'list', value: invitees.map((value) => ({ type: 'address', value })) },
      { type: 'int', value: FEE_COVER },
      { type: 'int', value: amountAettos },
    ],
  },
});

const revokeTx = (hash: string, invitee: string): MiddlewareTx => ({
  hash,
  micro_time: Date.UTC(2026, 11, 2),
  tx: { function: 'revoke_invitation_code', arguments: [{ type: 'address', value: invitee }] },
});

/** The app around a page, signed in as `account`. The card reads invites through this node. */
function appAt(url: string, account: string | undefined, sdk = createSigningSdk(account ?? '').sdk) {
  const store = createStore();
  store.set(activeAccountAtom, account);
  const SdkWrapper = sdkWrapper(sdk, {
    store,
    context: {
      activeNetwork: { name: 'ae_mainnet', middlewareUrl: MIDDLEWARE },
      nodes: [{ name: 'ae_mainnet', instance: new Node('https://node.invalid') }],
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const App = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <SdkWrapper>{children}</SdkWrapper>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return App;
}

const openInvitations = ({ account = INVITER as string | undefined } = {}) => (
  renderHook(() => useInvitations(), { wrapper: appAt('/', account) })
);

const statusOf = (
  result: { current: ReturnType<typeof useInvitations> },
  invitee: string,
) => result.current.invitations.find((invitation) => invitation.invitee === invitee);

let originalBase: string;
beforeEach(() => {
  originalBase = OpenAPI.BASE;
  OpenAPI.BASE = API;
  middlewarePages = [[]];
  claimPages = [[]];
  middlewareDown = false;
  requests.length = 0;
  treasury.registered.clear();
  treasury.redeemed.clear();
  treasury.revoked.length = 0;
  treasury.registerInvitationCode.mockReset().mockImplementation(
    async (invitees: string[], _feeCover: bigint, amount: bigint) => {
      invitees.forEach((invitee) => treasury.registered.set(invitee, amount));
    },
  );
  const refuseUnclaimable = (invitee: string) => {
    if (!treasury.registered.has(invitee)) throw new Error('INVITATION_NOT_REGISTERED');
    if (treasury.redeemed.has(invitee)) throw new Error('ALREADY_REDEEMED');
  };
  treasury.revokeInvitationCode.mockReset().mockImplementation(async (invitee: string) => {
    refuseUnclaimable(invitee);
    treasury.revoked.push(invitee);
  });
  treasury.getInvitationCode.mockReset().mockImplementation(async (invitee: string) => {
    if (!treasury.registered.has(invitee)) throw new Error('INVITATION_NOT_REGISTERED');
    return [INVITER, treasury.registered.get(invitee), treasury.redeemed.has(invitee)];
  });
  // Signed with the invite's secret, as the contract only lets the invitee account redeem.
  treasury.redeemInvitationCode.mockReset().mockImplementation(async (secret: `sk_${string}`) => {
    const invitee = new MemoryAccount(secret).address;
    refuseUnclaimable(invitee);
    treasury.redeemed.add(invitee);
  });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => serveNetwork(input)));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // SDK Buffer values need the same typed array prototype as tweetnacl's checks.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
});

afterEach(() => {
  OpenAPI.BASE = originalBase;
});

describe('creating invites', () => {
  it('funds one fresh account per invite with the amount and the redemption fee', async () => {
    const { result } = openInvitations();
    let secrets: string[] = [];
    await act(async () => {
      secrets = await result.current.generateInviteKeys(2.5, 3);
    });

    expect(treasury.registerInvitationCode).toHaveBeenCalledOnce();
    const [invitees, feeCover, amount] = treasury.registerInvitationCode.mock.calls[0];
    expect(invitees).toHaveLength(3);
    expect(new Set(invitees).size).toBe(3);
    expect(feeCover).toBe(FEE_COVER);
    expect(amount).toBe(2_500_000_000_000_000_000n);
    expect(secrets).toHaveLength(3);
  });

  it('hands out secrets that control exactly the accounts it funded', async () => {
    const { result } = openInvitations();
    let secrets: string[] = [];
    await act(async () => {
      secrets = await result.current.generateInviteKeys(0.1, 2);
    });

    const controlled = secrets.map((secret) => new MemoryAccount(secret as `sk_${string}`).address);
    expect(controlled.sort()).toEqual([...treasury.registered.keys()].sort());
  });

  it('puts the secret in the link fragment, which never reaches a server', async () => {
    const { result } = openInvitations();
    let secret = '';
    await act(async () => {
      [secret] = await result.current.generateInviteKeys(1);
    });

    const link = new URL(result.current.prepareInviteLink(secret));
    expect(link.origin).toBe(window.location.origin);
    expect(link.search).toBe('');
    expect(new URLSearchParams(link.hash.slice(1)).get('invite_code')).toBe(secret);
  });

  it('shows a new invite at once, before the middleware has indexed it', async () => {
    const { result } = openInvitations();
    let secret = '';
    await act(async () => {
      [secret] = await result.current.generateInviteKeys(2.5);
    });

    const [invitee] = treasury.registered.keys();
    await waitFor(() => expect(statusOf(result, invitee)).toMatchObject({
      status: 'created', amount: '2.5', revoked: false, claimed: false, secretKey: secret,
    }));
  });

  it('never writes an invite secret to browser storage', async () => {
    const { result } = openInvitations();
    let secrets: string[] = [];
    await act(async () => {
      secrets = await result.current.generateInviteKeys(1, 2);
    });

    const stored = JSON.stringify({ ...window.localStorage, ...window.sessionStorage });
    secrets.forEach((secret) => expect(stored).not.toContain(secret.slice(3)));
  });

  it('keeps nothing when the user declines to sign', async () => {
    treasury.registerInvitationCode.mockRejectedValueOnce(new Error('Rejected by user'));
    const { result } = openInvitations();

    await act(async () => {
      await expect(result.current.generateInviteKeys(1)).rejects.toThrow('Rejected by user');
    });
    expect(result.current.invitations).toEqual([]);
  });

  it('refuses to create invites without a signed-in account', async () => {
    const { result } = openInvitations({ account: '' });
    await expect(result.current.generateInviteKeys(1)).rejects.toThrow('No active account available');
    expect(treasury.registerInvitationCode).not.toHaveBeenCalled();
  });
});

describe('the status of sent invites', () => {
  it('lists every invitee of every registration, across middleware pages', async () => {
    middlewarePages = [
      [registerTx('th_first', ['ak_a', 'ak_b'], 1_000_000_000_000_000_000n)],
      [registerTx('th_second', ['ak_c'], 250_000_000_000_000_000n)],
    ];
    const { result } = openInvitations();

    await waitFor(() => expect(result.current.invitations).toHaveLength(3));
    expect(statusOf(result, 'ak_a')).toMatchObject({ status: 'created', amount: '1', hash: 'th_first' });
    expect(statusOf(result, 'ak_b')).toMatchObject({ status: 'created', amount: '1', hash: 'th_first' });
    expect(statusOf(result, 'ak_c')).toMatchObject({ status: 'created', amount: '0.25', hash: 'th_second' });
    expect(requests).toContain(
      `${MIDDLEWARE}/v3/transactions?contract=${INVITATIONS_CONTRACT}&caller_id=${INVITER}`,
    );
  });

  it('shows who claimed an invite, from every page of the backend', async () => {
    middlewarePages = [[registerTx('th_reg', ['ak_a', 'ak_b', 'ak_c'], 1_000_000_000_000_000_000n)]];
    claimPages = [
      [{
        receiver_address: 'ak_a',
        claimed: true,
        claimer_address: 'ak_friend',
        claimed_at: '2026-12-03T10:00:00Z',
        claim_tx_hash: 'th_claim',
      }],
      [{ receiver_address: 'ak_b', claimed: true }, { receiver_address: 'ak_c', claimed: false }],
    ];
    const { result } = openInvitations();

    await waitFor(() => expect(statusOf(result, 'ak_b')?.status).toBe('claimed'));
    expect(statusOf(result, 'ak_a')).toMatchObject({
      status: 'claimed', claimed: true, claimedBy: 'ak_friend', claimTxHash: 'th_claim',
    });
    expect(statusOf(result, 'ak_a')?.claimedAt).toEqual(expect.any(String));
    expect(statusOf(result, 'ak_c')?.status).toBe('created');
  });

  it('shows an invite revoked on chain as revoked, with the revoking transaction', async () => {
    middlewarePages = [[
      registerTx('th_reg', ['ak_a', 'ak_b'], 1_000_000_000_000_000_000n),
      revokeTx('th_revoke', 'ak_a'),
    ]];
    const { result } = openInvitations();

    await waitFor(() => expect(statusOf(result, 'ak_a')?.status).toBe('revoked'));
    expect(statusOf(result, 'ak_a')).toMatchObject({ revoked: true, revokeTxHash: 'th_revoke' });
    expect(statusOf(result, 'ak_b')?.status).toBe('created');
  });

  it('counts an invite as claimed even if a revoke was also sent', async () => {
    middlewarePages = [[
      registerTx('th_reg', ['ak_a'], 1_000_000_000_000_000_000n),
      revokeTx('th_revoke', 'ak_a'),
    ]];
    claimPages = [[{ receiver_address: 'ak_a', claimed: true, claimer_address: 'ak_friend' }]];
    const { result } = openInvitations();

    await waitFor(() => expect(statusOf(result, 'ak_a')?.status).toBe('claimed'));
  });

  it('still shows this session\'s invites while the middleware is down', async () => {
    middlewareDown = true;
    const { result } = openInvitations();
    await act(async () => {
      await result.current.generateInviteKeys(1);
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.invitations).toHaveLength(1);
    expect(result.current.invitations[0].status).toBe('created');
  });
});

describe('revoking an invite', () => {
  it('revokes on chain and shows it revoked at once', async () => {
    middlewarePages = [[registerTx('th_reg', ['ak_a'], 1_000_000_000_000_000_000n)]];
    treasury.registered.set('ak_a', 1n);
    const { result } = openInvitations();
    await waitFor(() => expect(statusOf(result, 'ak_a')?.status).toBe('created'));

    await act(() => result.current.revokeInvitation(statusOf(result, 'ak_a')!));

    expect(treasury.revoked).toEqual(['ak_a']);
    expect(statusOf(result, 'ak_a')?.status).toBe('revoked');
  });

  it('drops a session invite whose revoke succeeds before the middleware lists it', async () => {
    const { result } = openInvitations();
    await act(async () => {
      await result.current.generateInviteKeys(1);
    });
    const [invitee] = treasury.registered.keys();

    await act(() => result.current.revokeInvitation(statusOf(result, invitee)!));

    expect(treasury.revoked).toEqual([invitee]);
    expect(statusOf(result, invitee)).toBeUndefined();
  });

  it('drops an invite the chain never registered and still reports the failure', async () => {
    const { result } = openInvitations();
    await act(async () => {
      await result.current.generateInviteKeys(1);
    });
    const [invitee] = treasury.registered.keys();
    treasury.registered.delete(invitee);

    await act(async () => {
      await expect(result.current.revokeInvitation(statusOf(result, invitee)!))
        .rejects.toThrow('INVITATION_NOT_REGISTERED');
    });
    expect(statusOf(result, invitee)).toBeUndefined();
  });

  it('reloads the statuses when the invite was already claimed, without marking it revoked', async () => {
    middlewarePages = [[registerTx('th_reg', ['ak_a'], 1_000_000_000_000_000_000n)]];
    treasury.registered.set('ak_a', 1n);
    treasury.redeemed.add('ak_a');
    const { result } = openInvitations();
    await waitFor(() => expect(statusOf(result, 'ak_a')?.status).toBe('created'));
    claimPages = [[{ receiver_address: 'ak_a', claimed: true, claimer_address: 'ak_friend' }]];

    await act(async () => {
      await expect(result.current.revokeInvitation(statusOf(result, 'ak_a')!))
        .rejects.toThrow('ALREADY_REDEEMED');
    });

    await waitFor(() => expect(statusOf(result, 'ak_a')?.status).toBe('claimed'));
    expect(statusOf(result, 'ak_a')?.revoked).toBe(false);
  });
});

describe('an invite link', () => {
  it('lets the friend who opens it claim the invite, then forgets the secret', async () => {
    const { result } = openInvitations();
    let secret = '';
    await act(async () => {
      [secret] = await result.current.generateInviteKeys(2.5);
    });
    const [invitee] = treasury.registered.keys();
    const link = new URL(result.current.prepareInviteLink(secret));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<CollectInvitationLinkCard />, { wrapper: appAt(`${link.pathname}${link.hash}`, FRIEND) });
    fireEvent.click(await screen.findByRole('button', { name: 'Claim Reward' }));

    await screen.findByText('Invitation reward has been claimed successfully!');
    expect(treasury.getInvitationCode).toHaveBeenCalledWith(invitee);
    expect(treasury.redeemInvitationCode).toHaveBeenCalledWith(secret, FRIEND);
    expect(treasury.redeemed).toEqual(new Set([invitee]));

    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('is revoked by its sender only while the wallet stays on that account', async () => {
    const { result } = openInvitations();
    let secret = '';
    await act(async () => {
      [secret] = await result.current.generateInviteKeys(2.5);
    });
    const link = new URL(result.current.prepareInviteLink(secret));
    const wallet = createSigningSdk(INVITER);
    treasury.revokeInvitationCode.mockImplementation(async function revoke(this: { sdk: unknown }) {
      wallet.switchTo('ak_other');
      await requestSignature(this.sdk);
    });

    render(<CollectInvitationLinkCard />, {
      wrapper: appAt(`${link.pathname}${link.hash}`, INVITER, wallet.sdk),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Invitation' }));

    expect(await screen.findByText(new RegExp(new AccountChangedError().message)))
      .toBeInTheDocument();
    expect(wallet.prompts).toEqual([]);
  });
});
