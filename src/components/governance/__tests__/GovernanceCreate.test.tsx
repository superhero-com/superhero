import { AciContractCallEncoder } from '@aeternity/aepp-calldata';
import { encode, Encoding } from '@aeternity/aepp-sdk';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  MemoryRouter, Route, Routes, useParams,
} from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import POLL_ACI from '@/api/GovernancePollACI.json';
import REGISTRY_ACI from '@/api/GovernanceRegistryACI.json';
import { CONFIG } from '@/config';
import GovernanceCreate from '../GovernanceCreate';

const HEIGHT = 1_000_000;
const BLOCKS_PER_DAY = 480;

const pollCalls = new AciContractCallEncoder(POLL_ACI as never);
const registryCalls = new AciContractCallEncoder(REGISTRY_ACI as never);

/**
 * The poll contract and the governance registry as the chain takes them: each call is
 * encoded against the real ACI, so arguments the contracts cannot accept fail here too.
 */
class GovernanceChain {
  polls: Array<{
    address: string;
    metadata: { title: string; description: string; link: string };
    options: Map<bigint, string>;
    closeHeight?: bigint;
  }> = [];

  listed: Array<{ poll: string; isListed: boolean }> = [];

  failListings = 0;

  /** Every contract the form asked for, which it does before anything is signed. */
  opened: unknown[] = [];

  initialize({ aci, bytecode, address }: { aci: unknown; bytecode?: string; address?: string }) {
    this.opened.push(aci);
    if (aci === POLL_ACI && bytecode?.startsWith('cb_')) {
      return { init: async (...args: unknown[]) => this.deploy(args.slice(0, 3)) };
    }
    if (aci === REGISTRY_ACI && address === CONFIG.GOVERNANCE_CONTRACT_ADDRESS) {
      return { add_poll: async (...args: unknown[]) => this.list(args.slice(0, 2)) };
    }
    throw new Error('Not a governance contract');
  }

  private deploy(args: unknown[]) {
    const [metadata, options, closeHeight] = pollCalls
      .decodeCall('Poll', 'init', pollCalls.encodeCall('Poll', 'init', args)).args;
    const id = new Uint8Array(32).fill(this.polls.length + 1);
    const address = encode(id, Encoding.ContractAddress);
    this.polls.push({
      address, metadata, options, closeHeight,
    });
    return { address };
  }

  private list(args: unknown[]) {
    const [poll, isListed] = registryCalls
      .decodeCall('Registry', 'add_poll', registryCalls.encodeCall('Registry', 'add_poll', args)).args;
    if (this.failListings > 0) {
      this.failListings -= 1;
      throw new Error('Transaction was rejected');
    }
    this.listed.push({ poll, isListed });
    return { decodedResult: this.listed.length };
  }
}

let chain: GovernanceChain;
const wallet = { activeAccount: 'ak_creator' as string | undefined };

vi.mock('@/libs/initializeContractTyped', () => ({
  initializeContractTyped: async (_sdk: unknown, options: never) => chain.initialize(options),
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    sdk: chain,
    sdkInitialized: true,
    currentBlockHeight: HEIGHT,
    activeAccount: wallet.activeAccount,
  }),
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect wallet</button>,
}));

const PollPage = () => <p>{`Poll page ${useParams().id}`}</p>;

function renderForm() {
  render(
    <MemoryRouter initialEntries={['/voting/create']}>
      <Routes>
        <Route path="/voting/create" element={<GovernanceCreate />} />
        <Route path="/voting/p/:id" element={<PollPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

// The title's label also holds its character count.
const field = (name: string) => screen.getByRole('textbox', { name: new RegExp(`^${name}( |$)`) });
const type = (element: HTMLElement, value: string) => {
  fireEvent.change(element, { target: { value } });
};

function fillPoll(options = ['Yes', 'No']) {
  type(field('Title'), 'Raise the block reward');
  type(field('Description'), 'Should miners earn more?');
  type(field('Link'), 'https://forum.aeternity.com/t/block-reward');
  options.forEach((option, index) => type(field(`Option ${index + 1}`), option));
}

const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create Poll' }));

function listingFailsOnce() {
  chain.failListings = 1;
  // The form logs the failure it then shows.
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

beforeEach(() => {
  chain = new GovernanceChain();
  wallet.activeAccount = 'ak_creator';
});

describe('creating a governance poll', () => {
  it('deploys the poll, lists it in the registry and opens it', async () => {
    renderForm();
    fillPoll();
    create();

    await screen.findByText(/Poll page/);
    const { address } = chain.polls[0];
    expect(screen.getByText(`Poll page ${address}`)).toBeInTheDocument();
    expect(chain.polls).toEqual([{
      address,
      metadata: {
        title: 'Raise the block reward',
        description: 'Should miners earn more?',
        link: 'https://forum.aeternity.com/t/block-reward',
        spec_ref: undefined,
      },
      options: new Map([[0n, 'Yes'], [1n, 'No']]),
      // Unless the creator picks another, a poll runs for about 30 days.
      closeHeight: BigInt(HEIGHT + 30 * BLOCKS_PER_DAY),
    }]);
    expect(chain.listed).toEqual([{ poll: address, isListed: true }]);
  });

  it('can leave the poll out of the public list and never close it', async () => {
    renderForm();
    fillPoll();
    fireEvent.click(screen.getByRole('button', { name: 'Not Listed' }));
    type(screen.getByRole('spinbutton', { name: 'Close at height' }), '0');
    expect(screen.getByText('This poll will never close.')).toBeInTheDocument();
    create();

    await screen.findByText(/Poll page/);
    expect(chain.polls[0].closeHeight).toBeUndefined();
    expect(chain.listed).toEqual([{ poll: chain.polls[0].address, isListed: false }]);
  });

  it('numbers the options consecutively when one in the middle was cleared', async () => {
    renderForm();
    fillPoll(['Yes', 'Maybe', 'No']);
    type(field('Option 2'), '');
    create();

    await screen.findByText(/Poll page/);
    expect(chain.polls[0].options).toEqual(new Map([[0n, 'Yes'], [1n, 'No']]));
  });

  it('turns an estimated close date into a block height', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 1, 12, 0));
    renderForm();
    expect(screen.getByLabelText('Est. close date')).toHaveValue('2027-01-31');
    expect(screen.getByLabelText('Est. close time')).toHaveValue('12:00');

    const date = screen.getByLabelText('Est. close date');
    type(date, '2027-01-08');
    fireEvent.blur(date);
    expect(screen.getByRole('spinbutton', { name: 'Close at height' })).toHaveValue(HEIGHT + 7 * BLOCKS_PER_DAY);
  });

  it('lists what is missing and sends nothing', () => {
    renderForm();
    type(field('Option 1'), 'Only one');
    create();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Please provide a title.');
    expect(alert).toHaveTextContent('Please provide a description.');
    expect(alert).toHaveTextContent('Please provide a link.');
    expect(alert).toHaveTextContent('Please provide at least two options.');
    expect(chain.opened).toEqual([]);
  });

  it('refuses a link without http(s) and a closing height already passed', () => {
    renderForm();
    fillPoll();
    type(field('Link'), 'forum.aeternity.com/t/block-reward');
    type(screen.getByRole('spinbutton', { name: 'Close at height' }), String(HEIGHT));
    create();

    expect(screen.getByRole('alert')).toHaveTextContent('Your link must include http:// or https://.');
    expect(screen.getByRole('alert')).toHaveTextContent('The closing height lies in the past.');
    expect(chain.opened).toEqual([]);
  });

  it('suggests a forum thread for a link elsewhere', () => {
    renderForm();
    type(field('Link'), 'https://example.com/proposal');
    fireEvent.blur(field('Link'));
    expect(screen.getByText(/creating a thread in the æternity forum/)).toBeInTheDocument();
  });

  it('asks for a wallet instead of offering to create', () => {
    wallet.activeAccount = undefined;
    renderForm();
    expect(screen.getByRole('button', { name: 'Connect wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create Poll' })).not.toBeInTheDocument();
  });

  it('lists the poll it already deployed when listing failed, instead of deploying another', async () => {
    listingFailsOnce();
    renderForm();
    fillPoll();
    create();

    expect(await screen.findByText('Could not create your poll. Please try again.')).toBeInTheDocument();
    expect(chain.polls).toHaveLength(1);
    expect(chain.listed).toEqual([]);

    create();
    await screen.findByText(`Poll page ${chain.polls[0].address}`);
    expect(chain.polls).toHaveLength(1);
    expect(chain.listed).toEqual([{ poll: chain.polls[0].address, isListed: true }]);
  });

  it('deploys a new poll when the creator changes it after a failed listing', async () => {
    listingFailsOnce();
    renderForm();
    fillPoll();
    create();
    await screen.findByText('Could not create your poll. Please try again.');

    type(field('Title'), 'Raise the block reward by 10%');
    create();
    await screen.findByText(/Poll page/);
    expect(screen.getByText(`Poll page ${chain.polls[1].address}`)).toBeInTheDocument();
    expect(chain.polls.map(({ metadata }) => metadata.title))
      .toEqual(['Raise the block reward', 'Raise the block reward by 10%']);
    expect(chain.listed).toEqual([{ poll: chain.polls[1].address, isListed: true }]);
  });
});
