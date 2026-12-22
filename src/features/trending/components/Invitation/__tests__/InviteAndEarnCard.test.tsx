import { encode, Encoding, MemoryAccount } from '@aeternity/aepp-sdk';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import {
  aettos, createFakeAffiliationTreasury, invitationNetwork, type FakeAffiliationTreasury,
} from '@/__tests__/helpers/fakeAffiliationTreasury';
import { sdkWrapper } from '@/__tests__/helpers/sdkWrapper';
import { OpenAPI } from '@/api/generated';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { balanceAtom } from '@/atoms/walletAtoms';
import InviteAndEarnCard from '../InviteAndEarnCard';

const chain = vi.hoisted(() => ({ treasury: undefined as FakeAffiliationTreasury | undefined }));
vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bctsl-sdk')>()),
  initCommunityFactory: vi.fn(async () => ({
    affiliationTreasury: async () => chain.treasury!.model,
  })),
}));

const INVITER = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);

let store: ReturnType<typeof createStore>;
let treasury: FakeAffiliationTreasury;

beforeEach(() => {
  store = createStore();
  store.set(activeAccountAtom, INVITER);
  treasury = createFakeAffiliationTreasury({ caller: () => store.get(activeAccountAtom) });
  chain.treasury = treasury;
  treasury.balances.set(INVITER, aettos('10'));
  OpenAPI.BASE = 'https://api.test';
  vi.stubGlobal('fetch', vi.fn(invitationNetwork(treasury)));
  // The SDK's Buffer values need the typed array prototype tweetnacl checks against.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function openCard({
  getBalance = async (address: string) => treasury.balanceOf(address).toString(),
} = {}) {
  const wallet = { getBalance };
  const App = sdkWrapper(wallet, {
    store,
    context: { activeNetwork: { name: 'ae_mainnet', middlewareUrl: 'https://mdw.test/mdw' } },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><App><InviteAndEarnCard /></App></MemoryRouter>
    </QueryClientProvider>,
  );
}

/** A wallet that reports the balance only once `load` runs. */
function slowWallet() {
  let load!: (aettos: bigint) => void;
  const balance = new Promise<string>((resolve) => {
    load = (value) => resolve(value.toString());
  });
  return { getBalance: () => balance, load };
}

const amountField = () => screen.getByLabelText('Amount per invite (AE)');
const invitesField = () => screen.getByLabelText('Number of invites');
const generateButton = () => screen.getByRole('button', { name: /generate invite links|creating invites/i });

function fill(amount: string, invites: number) {
  fireEvent.change(amountField(), { target: { value: amount } });
  fireEvent.change(invitesField(), { target: { value: String(invites) } });
}

async function generate(amount: string, invites: number) {
  fill(amount, invites);
  fireEvent.click(generateButton());
  return screen.findByRole('dialog', { name: 'Copy Invite Links' });
}

const linksIn = (dialog: HTMLElement) => within(dialog).getAllByRole('textbox')
  .map((field) => (field as HTMLInputElement).value);

describe('funding invite links', () => {
  it('funds one link per invite, each worth the amount entered', async () => {
    openCard();

    const dialog = await generate('1.5', 3);

    const links = linksIn(dialog);
    expect(links).toHaveLength(3);
    // Whoever opens a link controls the invite's account, which holds 1.5 AE for them.
    await Promise.all(links.map(async (link) => {
      const secret = new URL(link).hash.match(/^#invite_code=(sk_\w+)$/)![1] as `sk_${string}`;
      const invite = new MemoryAccount(secret).address;
      expect(await treasury.model.getInvitationCode(invite)).toEqual([INVITER, aettos('1.5'), false]);
    }));
    expect(treasury.signed).toEqual([{ entrypoint: 'register_invitation_code', caller: INVITER }]);
    // Each invite also carries 0.001 AE to pay for its redemption.
    expect(treasury.balanceOf(INVITER)).toBe(aettos('10') - 3n * aettos('1.501'));
    expect(amountField()).toHaveValue(null);
  });

  it('keeps the links on screen until the user confirms they saved them', async () => {
    openCard();
    const dialog = await generate('1', 1);
    const close = within(dialog).getByRole('button', { name: 'Close' });

    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    expect(dialog).toBeInTheDocument();
    expect(close).toBeDisabled();
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toEqual([close]);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'I have copied the invitation links' }));
    fireEvent.click(close);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps the form and funds nothing when the user declines in the wallet', async () => {
    openCard();
    treasury.declineNextSignature();

    fill('1.5', 2);
    fireEvent.click(generateButton());

    expect(await screen.findByText('Operation rejected by user')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(amountField()).toHaveValue(1.5);
    expect(generateButton()).toBeEnabled();
    expect(treasury.balanceOf(INVITER)).toBe(aettos('10'));
  });

  it('asks for an amount before involving the wallet', async () => {
    openCard();

    fireEvent.click(generateButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Please enter an amount');
    expect(amountField()).toHaveFocus();
    expect(treasury.signed).toEqual([]);
  });

  describe('checking the balance', () => {
    it('blocks invites the balance cannot cover once each carries its redemption fee', async () => {
      treasury.balances.set(INVITER, aettos('3'));
      openCard();

      fill('1', 3);

      expect(await screen.findByText('Not enough balance. You need 3.003 AE.')).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();
      fireEvent.submit(generateButton().closest('form')!);
      expect(treasury.signed).toEqual([]);
    });

    it('lets the user fund the invites once they fit the balance', async () => {
      // A little over the 3.003 AE the invites take, as the wallet also wants the network fee.
      treasury.balances.set(INVITER, aettos('3.01'));
      openCard();
      fill('2', 2);
      expect(await screen.findByText('Not enough balance. You need 4.002 AE.')).toBeInTheDocument();

      await generate('1', 3);

      expect(screen.queryByText(/not enough balance/i)).not.toBeInTheDocument();
      expect(treasury.balanceOf(INVITER)).toBe(aettos('0.007'));
    });

    it('reads an amount typed with an exponent as the browser does', async () => {
      openCard();

      fill('1E3', 1);

      expect(await screen.findByText('Not enough balance. You need 1000.001 AE.')).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();
    });

    it('asks for an amount, not for more balance, when the amount is zero', async () => {
      treasury.balances.set(INVITER, 0n);
      openCard();
      fill('1', 1);
      expect(await screen.findByText(/not enough balance/i)).toBeInTheDocument();

      fill('0', 1);
      fireEvent.click(generateButton());

      expect(await screen.findByRole('alert')).toHaveTextContent('Please enter an amount');
      expect(screen.queryByText(/not enough balance/i)).not.toBeInTheDocument();
    });

    it('says nothing about the balance before it has loaded', async () => {
      const wallet = slowWallet();
      openCard(wallet);

      fill('1.5', 2);

      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(screen.queryByText(/not enough balance/i)).not.toBeInTheDocument();
      expect(generateButton()).toBeEnabled();

      wallet.load(aettos('3'));

      expect(await screen.findByText('Not enough balance. You need 3.002 AE.')).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();
    });

    it('leaves a stored balance that is not whole aettos unchecked until the wallet reports one', async () => {
      store.set(balanceAtom, { [INVITER]: '0.5' });
      const wallet = slowWallet();
      openCard(wallet);

      fill('1', 1);

      expect(screen.queryByText(/not enough balance/i)).not.toBeInTheDocument();
      expect(generateButton()).toBeEnabled();
      wallet.load(aettos('0.5'));
      expect(await screen.findByText('Not enough balance. You need 1.001 AE.')).toBeInTheDocument();
    });
  });

  it('asks a visitor to connect a wallet instead', () => {
    store.set(activeAccountAtom, undefined);
    openCard();

    expect(amountField()).toBeDisabled();
    expect(invitesField()).toBeDisabled();
    expect(screen.queryByRole('button', { name: /generate invite links/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /connect wallet to generate/i })).toBeInTheDocument();
  });
});
