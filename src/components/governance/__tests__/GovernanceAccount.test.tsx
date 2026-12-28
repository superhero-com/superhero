import { AciContractCallEncoder } from '@aeternity/aepp-calldata';
import { encode, Encoding } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import REGISTRY_ACI from '@/api/GovernanceRegistryACI.json';
import { CONFIG } from '@/config';
import { Decimal } from '@/libs/decimal';
import Governance from '@/views/Governance';

const address = (fill: number) => encode(new Uint8Array(32).fill(fill), Encoding.AccountAddress);
const ME = address(1);
const FRIEND = address(2);
const OTHER_FRIEND = address(3);
const FAN = address(4);
const SECOND_ACCOUNT = address(5);

const registryCalls = new AciContractCallEncoder(REGISTRY_ACI as never);

const wallet = {
  // The account the page shows, and the one the wallet signs with.
  activeAccount: ME as string | undefined,
  signingAccount: ME as string,
};
const walletSdk = {
  _resolveAccount: (account = { address: wallet.signingAccount }) => account,
  getContext: (options: { onAccount?: { address: string } } = {}) => ({
    onAccount: { address: wallet.signingAccount }, ...options,
  }),
};

/**
 * Who delegated to whom, as the governance registry keeps it. Calls are encoded against the real
 * ACI, so arguments the contract cannot accept fail here too.
 */
class Registry {
  delegations = new Map<string, string>();

  /** Transactions are mined once this resolves; a rejection is a failed one. */
  mined: Promise<void> = Promise.resolve();

  signed: string[] = [];

  initialize(
    { address: contract, onAccount }: { address: string; onAccount: { address: string } },
  ) {
    if (contract !== CONFIG.GOVERNANCE_CONTRACT_ADDRESS) throw new Error('Not the registry');
    const call = (method: string, ...args: unknown[]) => registryCalls
      .decodeCall('Registry', method, registryCalls.encodeCall('Registry', method, args)).args;
    const send = async (method: string, apply: () => void) => {
      this.signed.push(`${method} as ${onAccount.address}`);
      await this.mined;
      apply();
    };
    return {
      delegatee: async (account: string) => ({
        decodedResult: this.delegations.get(call('delegatee', account)[0]),
      }),
      delegate: async (to: string) => {
        const [delegatee] = call('delegate', to);
        await send('delegate', () => this.delegations.set(onAccount.address, delegatee));
      },
      revoke_delegation: () => send('revoke_delegation', () => this.delegations.delete(onAccount.address)),
    };
  }
}

let registry: Registry;
let delegators: Record<string, { delegator: string; balance: string }[]>;

vi.mock('@aeternity/aepp-sdk', async (original) => ({
  ...await original<object>(),
  Contract: { initialize: async (options: never) => registry.initialize(options) },
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ activeAccount: wallet.activeAccount, sdk: walletSdk }),
}));
vi.mock('@/hooks/useAccount', () => ({
  useAccount: () => ({ decimalBalance: Decimal.from('12.5') }),
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect wallet</button>,
}));

/** The governance server: who delegated to an account, and word of new transactions. */
const governanceServer = async (url: string, init?: RequestInit) => {
  const account = url.match(/\/delegatedPower\/(ak_\w+)$/)?.[1];
  if (init?.method === 'post') return new Response(null, { status: 200 });
  if (!account) throw new Error(`Unexpected request: ${url}`);
  return Response.json({ flattenedDelegationTree: delegators[account] ?? [] });
};

const page = () => (
  <MemoryRouter initialEntries={['/voting/account']}>
    <Routes>
      <Route path="/voting/account" element={<Governance />} />
    </Routes>
  </MemoryRouter>
);

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = render(page(), { wrapper });
  return {
    switchTo: (account: string) => {
      wallet.activeAccount = account;
      wallet.signingAccount = account;
      view.rerender(page());
    },
  };
}

const delegateField = () => screen.getByRole('textbox', { name: 'Delegate to address' });
const saveButton = () => screen.getByRole('button', { name: 'Save Delegation' });
const enter = (value: string) => fireEvent.change(delegateField(), { target: { value } });
/** The address the page shows under "Currently Delegated", if any. */
const currentDelegate = () => screen.queryByText('Currently Delegated')?.nextSibling?.textContent;

beforeEach(() => {
  registry = new Registry();
  delegators = {};
  wallet.activeAccount = ME;
  wallet.signingAccount = ME;
  vi.stubGlobal('fetch', vi.fn(governanceServer));
});

describe('voting power', () => {
  it('delegates the vote, says so and shows the new delegate', async () => {
    renderPage();
    enter(FRIEND);
    fireEvent.click(saveButton());

    expect(await screen.findByRole('status')).toHaveTextContent('Your voting power has been successfully delegated.');
    expect(registry.delegations).toEqual(new Map([[ME, FRIEND]]));
    expect(currentDelegate()).toBe(FRIEND);
  });

  it('opens with the delegate on chain, who can be replaced', async () => {
    registry.delegations.set(ME, FRIEND);
    renderPage();
    await waitFor(() => expect(currentDelegate()).toBe(FRIEND));
    expect(delegateField()).toHaveValue(FRIEND);

    enter(OTHER_FRIEND);
    fireEvent.click(saveButton());

    await waitFor(() => expect(currentDelegate()).toBe(OTHER_FRIEND));
    expect(registry.delegations.get(ME)).toBe(OTHER_FRIEND);
  });

  it('takes the vote back', async () => {
    registry.delegations.set(ME, FRIEND);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Delegation' }));

    expect(await screen.findByRole('status')).toHaveTextContent('You now have full control of your voting power.');
    expect(registry.delegations.size).toBe(0);
    // The address field follows the refreshed delegation in a separate effect.
    await waitFor(() => {
      expect(currentDelegate()).toBeUndefined();
      expect(delegateField()).toHaveValue('');
      expect(screen.queryByRole('button', { name: 'Revoke Delegation' })).not.toBeInTheDocument();
    });
  });

  it.each([
    ['nothing', ''],
    ['your own address', ME],
    ['an address with a typo', `${FRIEND.slice(0, -1)}${FRIEND.endsWith('1') ? '2' : '1'}`],
    ['a contract', FRIEND.replace('ak_', 'ct_')],
    ['a .chain name', 'friend.chain'],
  ])('does not offer to delegate to %s', (_, value) => {
    renderPage();
    enter(value);

    expect(saveButton()).toBeDisabled();
    fireEvent.submit(delegateField().closest('form')!);
    expect(registry.signed).toEqual([]);
  });

  it('accepts an address pasted with spaces around it', async () => {
    renderPage();
    enter(`  ${FRIEND}\n`);
    fireEvent.click(saveButton());

    await waitFor(() => expect(registry.delegations.get(ME)).toBe(FRIEND));
  });

  it('asks the wallet once while a delegation is being mined', async () => {
    let mine!: () => void;
    registry.mined = new Promise((resolve) => { mine = resolve; });
    registry.delegations.set(ME, OTHER_FRIEND);
    renderPage();
    const revoke = await screen.findByRole('button', { name: 'Revoke Delegation' });
    enter(FRIEND);
    fireEvent.click(saveButton());

    expect(await screen.findByRole('button', { name: 'Saving Delegation...' })).toBeDisabled();
    expect(revoke).toBeDisabled();
    fireEvent.submit(delegateField().closest('form')!);

    await act(async () => mine());
    await waitFor(() => expect(currentDelegate()).toBe(FRIEND));
    expect(registry.signed).toEqual([`delegate as ${ME}`]);
  });

  it('still waits for a delegation after a visit to another account', async () => {
    let mine!: () => void;
    registry.mined = new Promise((resolve) => { mine = resolve; });
    const { switchTo } = renderPage();
    enter(FRIEND);
    fireEvent.click(saveButton());
    await screen.findByRole('button', { name: 'Saving Delegation...' });

    switchTo(SECOND_ACCOUNT);
    enter(OTHER_FRIEND);
    expect(saveButton()).toBeEnabled();

    switchTo(ME);
    enter(OTHER_FRIEND);
    expect(screen.getByRole('button', { name: 'Saving Delegation...' })).toBeDisabled();
    fireEvent.submit(delegateField().closest('form')!);

    await act(async () => mine());
    await waitFor(() => expect(currentDelegate()).toBe(FRIEND));
    expect(registry.signed).toEqual([`delegate as ${ME}`]);
    enter(OTHER_FRIEND);
    await waitFor(() => expect(saveButton()).toBeEnabled());
  });

  it('keeps the old delegate on screen when the transaction fails, and can try again', async () => {
    registry.delegations.set(ME, FRIEND);
    registry.mined = Promise.reject(new Error('Transaction was rejected'));
    registry.mined.catch(() => {});
    renderPage();
    await waitFor(() => expect(currentDelegate()).toBe(FRIEND));
    enter(OTHER_FRIEND);
    fireEvent.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Please try again or check your connection.');
    expect(currentDelegate()).toBe(FRIEND);
    expect(delegateField()).toHaveValue(OTHER_FRIEND);

    registry.mined = Promise.resolve();
    fireEvent.click(saveButton());
    await waitFor(() => expect(currentDelegate()).toBe(OTHER_FRIEND));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('signs nothing when the wallet is on another account than the page', async () => {
    wallet.signingAccount = SECOND_ACCOUNT;
    renderPage();
    enter(FRIEND);
    fireEvent.click(saveButton());

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(registry.signed).toEqual([]);
  });

  it('shows the delegation of the account the wallet switched to', async () => {
    registry.delegations.set(ME, FRIEND);
    const { switchTo } = renderPage();
    await waitFor(() => expect(currentDelegate()).toBe(FRIEND));

    switchTo(SECOND_ACCOUNT);

    await waitFor(() => expect(currentDelegate()).toBeUndefined());
    // A delegate left in the field could be saved for the wrong account.
    expect(delegateField()).toHaveValue('');
  });

  it('does not tell the next account that its vote was delegated', async () => {
    const { switchTo } = renderPage();
    enter(FRIEND);
    fireEvent.click(saveButton());
    await screen.findByRole('status');

    switchTo(SECOND_ACCOUNT);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(registry.delegations).toEqual(new Map([[ME, FRIEND]]));
  });

  it('lists who delegated to you, with their stake', async () => {
    delegators[ME] = [
      { delegator: FAN, balance: '1500500000000000000000' },
      { delegator: FRIEND, balance: '21408513364671224' },
    ];
    renderPage();

    expect(await screen.findByText('2 people trust you with their votes')).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).getByText(FAN)).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('1,500.5 AE');
    expect(rows[1]).toHaveTextContent('0.0214 AE');
  });

  it('says the delegators could not be loaded instead of showing none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load account information');
    expect(screen.queryByText(/people trust you/)).not.toBeInTheDocument();
  });

  it('asks a visitor to connect a wallet', () => {
    wallet.activeAccount = undefined;
    renderPage();

    expect(screen.getByRole('button', { name: 'Connect wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
