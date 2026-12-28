import { encode, Encoding, MemoryAccount } from '@aeternity/aepp-sdk';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore } from 'jotai';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, onTestFinished, vi,
} from 'vitest';

import {
  aettos, createFakeAffiliationTreasury, invitationNetwork, type FakeAffiliationTreasury,
} from '@/__tests__/helpers/fakeAffiliationTreasury';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { createSigningSdk, signAs } from '@/__tests__/helpers/signingSdk';
import { OpenAPI } from '@/api/generated';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { changeLanguage } from '@/i18n';
import { AccountChangedError } from '@/utils/pinSigner';
import InvitationList from '../InvitationList';
import InviteAndEarnCard from '../InviteAndEarnCard';

const chain = vi.hoisted(() => ({
  treasury: undefined as FakeAffiliationTreasury | undefined,
  // What the app set the treasury up with, which signs its calls.
  sdk: undefined as unknown,
}));
vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bctsl-sdk')>()),
  initCommunityFactory: vi.fn(async (sdk: unknown) => ({
    affiliationTreasury: async () => {
      chain.sdk = sdk;
      return chain.treasury!.model;
    },
  })),
}));

const INVITER = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);
const FRIEND = encode(new Uint8Array(32).fill(2), Encoding.AccountAddress);
const OTHER = encode(new Uint8Array(32).fill(3), Encoding.AccountAddress);

let store: ReturnType<typeof createStore>;
let treasury: FakeAffiliationTreasury;
let signer: ReturnType<typeof createSigningSdk>;
let clipboard: string[];

beforeEach(() => {
  store = createStore();
  store.set(activeAccountAtom, INVITER);
  signer = createSigningSdk(INVITER);
  chain.sdk = signer.sdk;
  treasury = createFakeAffiliationTreasury({ caller: () => signAs(chain.sdk) });
  chain.treasury = treasury;
  treasury.balances.set(INVITER, aettos('10'));
  OpenAPI.BASE = 'https://api.test';
  vi.stubGlobal('fetch', vi.fn(invitationNetwork(treasury)));
  clipboard = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => { clipboard.push(text); } },
  });
  // The SDK's Buffer values need the typed array prototype tweetnacl checks against.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/** Invites the inviter funded in an earlier visit: on chain, with their links long shared. */
async function invitesSentEarlier(count: number, ae = '1') {
  const invites = Array.from({ length: count }, () => MemoryAccount.generate());
  await treasury.model.registerInvitationCode(
    invites.map(({ address }) => address),
    10n ** 15n,
    aettos(ae),
  );
  return invites;
}

function openPage(page: ReactNode) {
  const sdk = Object.assign(signer.sdk, {
    getBalance: async (address: string) => treasury.balanceOf(address).toString(),
  });
  const App = sdkWrapper(sdk, {
    store,
    context: { activeNetwork: { name: 'ae_mainnet', middlewareUrl: 'https://mdw.test/mdw' } },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><App>{page}</App></MemoryRouter>
    </QueryClientProvider>,
  );
}

// Each invite has a single row at all viewport sizes.
const revokeButtons = () => screen.queryAllByRole('button', { name: /^(Revoke|Отозвать)$/ });
const revokingButtons = () => screen.queryAllByRole('button', { name: /Revoking\.\.\.$/ });

describe('the invitations list', () => {
  it('revokes an unclaimed invite and returns its amount to the inviter', async () => {
    const [first] = await invitesSentEarlier(2, '1.5');
    const before = treasury.balanceOf(INVITER);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(2));

    fireEvent.click(revokeButtons()[0]);

    await waitFor(() => expect(screen.getAllByText('Revoked')).toHaveLength(1));
    expect(revokeButtons()).toHaveLength(1);
    expect(treasury.signed.slice(-1)).toEqual([{ entrypoint: 'revoke_invitation_code', caller: INVITER }]);
    expect(treasury.balanceOf(INVITER) - before).toBe(aettos('1.5'));
    await expect(treasury.model.getInvitationCode(first.address)).rejects.toThrow('Key does not exist');
  });

  it('says why a revoke failed, and offers it again, when the user declines it in the wallet', async () => {
    await invitesSentEarlier(1, '1.5');
    const before = treasury.balanceOf(INVITER);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    treasury.declineNextSignature();

    fireEvent.click(revokeButtons()[0]);
    expect(revokingButtons()).toHaveLength(1);

    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    revokeButtons().forEach((button) => expect(button).toBeEnabled());
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to revoke invitation. Operation rejected by user');
    expect(screen.getAllByText('Awaiting claim')).toHaveLength(1);
    expect(treasury.balanceOf(INVITER)).toBe(before);
    expect(treasury.signed.map(({ entrypoint }) => entrypoint)).toEqual(['register_invitation_code']);

    fireEvent.click(revokeButtons()[0]);
    await waitFor(() => expect(screen.getAllByText('Revoked')).toHaveLength(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says in Russian why a revoke failed', async () => {
    await changeLanguage('ru');
    onTestFinished(() => { changeLanguage('en'); });
    await invitesSentEarlier(1);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    treasury.declineNextSignature();

    fireEvent.click(revokeButtons()[0]);

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось отозвать приглашение.');
  });

  it.each([
    ['en', 'This invitation has already been claimed.'],
    ['ru', 'Это приглашение уже использовано.'],
  ] as const)('says the invite was claimed when a friend was faster than the revoke (%s)', async (language, message) => {
    await changeLanguage(language);
    onTestFinished(() => { changeLanguage('en'); });
    const [invite] = await invitesSentEarlier(1);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    await treasury.model.redeemInvitationCode(invite.secretKey, FRIEND);

    fireEvent.click(revokeButtons()[0]);

    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(await screen.findAllByText(/^(Claimed|Получено)$/)).toHaveLength(1);
  });

  it('drops the error of a failed revoke when the account changes', async () => {
    await invitesSentEarlier(1);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    treasury.declineNextSignature();
    fireEvent.click(revokeButtons()[0]);
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    act(() => store.set(activeAccountAtom, OTHER));

    expect(await screen.findByText('No invitations yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a claimed invite with who claimed it, and nothing to revoke', async () => {
    const [invite] = await invitesSentEarlier(1);
    await treasury.model.redeemInvitationCode(invite.secretKey, FRIEND);
    openPage(<InvitationList />);

    expect(await screen.findAllByText(/^(Claimed|Получено)$/)).toHaveLength(1);
    expect(screen.getAllByTitle(FRIEND)).toHaveLength(1);
    expect(revokeButtons()).toEqual([]);
  });

  it('copies the link of an invite created in this visit, which lets a friend claim it', async () => {
    openPage(
      <>
        <InviteAndEarnCard />
        <InvitationList />
      </>,
    );
    fireEvent.change(screen.getByLabelText('Amount per invite (AE)'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /generate invite links/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Copy Invite Links' });
    const shown = (within(dialog).getByRole('textbox') as HTMLInputElement).value;
    const close = within(dialog).getByRole('button', { name: 'Close' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'I have copied the invitation links' }));
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(screen.getAllByTitle('Click to copy link')[0]);

    await waitFor(() => expect(clipboard).toEqual([shown]));
    const secret = new URL(shown).hash.replace('#invite_code=', '') as `sk_${string}`;
    await treasury.model.redeemInvitationCode(secret, FRIEND);
    expect(treasury.balanceOf(FRIEND)).toBe(aettos('2'));
  });

  it('keeps each invite locked while its own revoke waits in the wallet', async () => {
    await invitesSentEarlier(2);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(2));
    const wallet = treasury.pauseWallet();

    fireEvent.click(revokeButtons()[0]);
    await waitFor(() => expect(revokingButtons()).toHaveLength(1));
    fireEvent.click(revokeButtons()[0]);
    await waitFor(() => expect(wallet.requests).toHaveLength(2));

    expect(revokeButtons()).toEqual([]);
    expect(revokingButtons()).toHaveLength(2);
    revokingButtons().forEach((button) => expect(button).toBeDisabled());

    wallet.resume();
    await waitFor(() => expect(screen.getAllByText('Revoked')).toHaveLength(2));
    expect(treasury.signed.filter(({ entrypoint }) => entrypoint === 'revoke_invitation_code')).toHaveLength(2);
  });

  it('asks for no signature when the wallet switches before the revoke reaches it', async () => {
    await invitesSentEarlier(1);
    openPage(<InvitationList />);
    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    const askedBefore = [...signer.prompts];
    const network = invitationNetwork(treasury);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      signer.switchTo(OTHER);
      return network(input);
    }));

    fireEvent.click(revokeButtons()[0]);
    expect(revokingButtons()).toHaveLength(1);

    await waitFor(() => expect(revokeButtons()).toHaveLength(1));
    expect(signer.prompts).toEqual(askedBefore);
    expect(screen.getByRole('alert')).toHaveTextContent(new AccountChangedError().message);
  });

  it('never shows the previous account\'s invites after the wallet switches', async () => {
    await invitesSentEarlier(2);
    const network = invitationNetwork(treasury);
    let releaseInviterCalls!: () => void;
    const inviterCallsHeld = new Promise<void>((resolve) => { releaseInviterCalls = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/v3/transactions') && url.searchParams.get('caller_id') === INVITER) {
        await inviterCallsHeld;
      }
      return network(input);
    }));
    openPage(<InvitationList />);

    act(() => store.set(activeAccountAtom, OTHER));
    expect(await screen.findByText('No invitations yet.')).toBeInTheDocument();
    await act(async () => {
      releaseInviterCalls();
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    });

    expect(screen.getByText('No invitations yet.')).toBeInTheDocument();
    expect(revokeButtons()).toEqual([]);
  });
});
