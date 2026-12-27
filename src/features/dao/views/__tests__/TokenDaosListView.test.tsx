import React from 'react';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  Link, MemoryRouter, Route, Routes,
} from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDefaultStore } from 'jotai';
import {
  currencyRatesAtom, currencyRatesLastErrorAtAtom, currencyRatesUpdatedAtAtom,
} from '@/atoms/currencyAtoms';
import { CONFIG } from '@/config';
import { DAO_INCOMPATIBLE, VOTE_EXPIRED, VOTE_REPLACED } from '@/features/dao/utils/daoErrors';
import {
  getSentVote, saveSentVote, SentVote, SentVoteOutcome,
} from '@/features/dao/utils/sentVote';
import TokenDaosListView from '../TokenDaosListView';

const { SALE, DAO, AK } = vi.hoisted(() => ({
  SALE: 'ct_1PnNLieJHnXKX3MShkSAMX9gcNgYEhxzqYqpQcqgFp75sWNWX',
  DAO: 'ct_21T9r7WsZuTuM8VvxmL53ZhUKZEq5qLFw1Efh41cBCxyWcLssz',
  AK: 'ak_46WPtSJH9Mc1rNbRaWo6k2v6Bm8dc1FuCFxS2n6gFo7M27Ucu',
}));
const E18 = 10n ** 18n;

const vote = (id: number, status: string, yes: bigint, subject: any) => ({
  id: BigInt(id),
  address: `ct_vote${id}`,
  applied: status === 'applied',
  status,
  state: {
    author: AK,
    close_height: 200n,
    create_height: 100n,
    metadata: { subject, description: `Proposal ${id}`, link: '' },
    vote_state: new Map([[true, yes], [false, 0n]]),
    vote_accounts: new Map(),
  },
});

let mockVotes: any[] = [];
let mockMissing = 0;
let mockEarlier: Record<string, any> = {};
const retryMissing = vi.fn();
let mockAccount: string | undefined;
const created: any[] = [];
// The DAO and the saved scope each vote was sent with.
const createdVia: { dao: { sale: string; signer: string }; scope: unknown }[] = [];
let createError: Error | undefined;
// Holds the wallet prompt open until it resolves.
let signature: Promise<void> | undefined;
// What the chain says about the sent vote, per lookup; the last one stays.
let outcomes: (SentVoteOutcome | Promise<SentVoteOutcome>)[] = [];
let lookups: string[] = [];
const CREATED: SentVoteOutcome = { state: 'created', vote: { id: 7n, address: 'ct_new' } };
const canReplaceDao = vi.fn();
const ensureReplacement = vi.fn();
const { SDK } = vi.hoisted(() => ({ SDK: { api: {}, _resolveAccount: () => ({ address: '' }) } }));

vi.mock('@/@components/Address/AddressAvatarWithChainName', () => ({
  AddressAvatarWithChainName: ({ address }: { address: string }) => (
    <span>{address.slice(0, 8)}</span>
  ),
}));
vi.mock('@/features/shared/components', () => ({ LivePriceFormatter: () => <span>9,306 AE</span> }));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock('@/hooks', () => ({
  useAccount: () => ({ activeAccount: mockAccount, balance: (1000n * E18).toString() }),
  useAeSdk: () => ({
    activeAccount: mockAccount,
    staticAeSdk: SDK,
    sdk: Object.assign(SDK, { _resolveAccount: () => ({ address: mockAccount }) }),
  }),
}));
vi.mock('@/features/dao/utils/saleDao', () => ({
  saleDao: async (sdk: { address: string }, sale: string) => ({ sale, signer: sdk.address }),
}));
vi.mock('@/features/dao/utils/createVote', () => ({
  sendVote: async (dao: any, scope: any, metadata: any) => {
    await signature;
    if (createError) throw createError;
    created.push(metadata);
    createdVia.push({ dao, scope });
    saveSentVote({
      ...scope, contractAddress: 'ct_dao', hash: 'th_sent', nonce: 1, ttl: 170,
    });
  },
}));
vi.mock('@/features/dao/utils/sentVote', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkSentVote: async (sent: SentVote) => {
    lookups.push(sent.hash);
    return outcomes.length > 1 ? outcomes.shift() : outcomes[0];
  },
}));
vi.mock('@/features/dao/utils/replacementDao', () => ({
  canReplaceDao: (...args: unknown[]) => canReplaceDao(...args),
  ensureReplacement: (...args: unknown[]) => ensureReplacement(...args),
}));
vi.mock('@/features/dao/hooks/useDaoVotes', () => ({
  daoVotesQueryKey: (a?: string) => ['dao-votes', a],
  useDaoVotes: () => ({
    votes: mockVotes,
    openCount: mockVotes.filter((v) => v.status === 'open').length,
    data: { voteTimeout: 960, tokenSupply: 100n * E18, votes: mockVotes },
    isLoading: false,
    isError: false,
    refetch: () => undefined,
    missingCount: mockMissing,
    retryMissing,
    retryingMissing: false,
    currentBlockHeight: 150,
  }),
  useEarlierDaoVotes: () => ({
    replaced: false,
    votes: [],
    missingCount: 0,
    isError: false,
    currentBlockHeight: 150,
    ...mockEarlier,
  }),
}));
vi.mock('@/api/generated', () => ({
  TokensService: {
    findByAddress: async () => ({
      name: 'WORD-CRAFT',
      symbol: 'WC',
      sale_address: SALE,
      dao_address: DAO,
      dao_balance: (9306n * E18).toString(),
      holders_count: 316,
    }),
  },
}));

const invalidated: unknown[] = [];

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.invalidateQueries = async (filters) => { invalidated.push(filters?.queryKey); };
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Link to="/elsewhere">leave</Link>
        <Routes>
          <Route path="/elsewhere" element={<div>another page</div>} />
          <Route path="/trends/dao/:saleAddress" element={<TokenDaosListView />} />
          <Route path="/trends/dao/:saleAddress/vote/7/ct_new" element={<div>vote page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  mockAccount = undefined;
  created.length = 0;
  createdVia.length = 0;
  createError = undefined;
  signature = undefined;
  outcomes = [CREATED];
  lookups = [];
  invalidated.length = 0;
  mockMissing = 0;
  mockEarlier = {};
  mockVotes = [
    vote(1, 'open', 40n * E18, { VotePayoutAmount: [AK, 1500n * E18] }),
    vote(0, 'failed', 1n * E18, { AddModerator: [AK] }),
  ];
});

describe('TokenDaosListView', () => {
  it('lists votes in plain words with status, bars and counts', async () => {
    renderAt(`/trends/dao/${SALE}`);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('#WORD-CRAFT');
    expect(screen.getByTestId('dao-open-votes')).toHaveTextContent('1');
    const items = within(screen.getByRole('region', { name: 'Proposals' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Send 1,500 AE from the community fund to')).toBeInTheDocument();
    expect(within(items[0]).getByText('Open')).toBeInTheDocument();
    expect(within(items[0]).getByRole('progressbar', { name: '40% of all tokens voted, 10% needed' })).toBeInTheDocument();
    expect(within(items[1]).getByText('Not passed')).toBeInTheDocument();
    expect(within(items[0]).getByRole('link', { name: 'Vote #1' }))
      .toHaveAttribute('href', `/trends/dao/${SALE}/vote/1/ct_vote1`);
    expect(within(items[1]).getByRole('link', { name: 'See result #0' }))
      .toHaveAttribute('href', `/trends/dao/${SALE}/vote/0/ct_vote0`);
  });

  it('shows an event funding vote with its event and the reason, not the raw line', async () => {
    const ev = vote(2, 'open', 40n * E18, { VotePayoutAmount: [AK, 300n * E18] });
    ev.state.metadata.description = 'Event: Superhero Meetup | Sofia | 2099-03-14\nVenue and snacks';
    mockVotes = [ev];
    renderAt(`/trends/dao/${SALE}`);
    const [item] = within(await screen.findByRole('region', { name: 'Proposals' })).getAllByRole('listitem');
    expect(within(item).getByText('Fund Superhero Meetup: send 300 AE to')).toBeInTheDocument();
    expect(within(item).getByText('Event')).toBeInTheDocument();
    expect(within(item).getByText('Superhero Meetup · Sofia · Mar 14, 2099')).toBeInTheDocument();
    expect(within(item).getByText('Venue and snacks')).toBeInTheDocument();
    expect(within(item).queryByText(/Event: Superhero/)).toBeNull();
  });

  it('links to holders and focuses the filtered proposals from the fund header', async () => {
    renderAt(`/trends/dao/${SALE}`);
    expect(await screen.findByRole('link', { name: /316 Token holders/i }))
      .toHaveAttribute('href', '/trends/tokens/WORD-CRAFT?tab=holders');
    expect(screen.getByRole('link', { name: 'Posts · #WORD-CRAFT' }))
      .toHaveAttribute('href', '/trends/tokens/WORD-CRAFT');
    expect(screen.getByRole('link', { name: '#WORD-CRAFT chat' }))
      .toHaveAttribute('href', '/trends/tokens/WORD-CRAFT?tab=chat');
    const list = screen.getByRole('region', { name: 'Proposals' });
    fireEvent.click(screen.getByRole('button', { name: /Active proposals/ }));
    expect(list).toHaveFocus();
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Total proposals/ }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('only displays the USD equivalent when a current rate is available', async () => {
    renderAt(`/trends/dao/${SALE}`);
    await screen.findByRole('heading', { level: 1 });
    const store = getDefaultStore();
    const original = store.get(currencyRatesAtom);
    try {
      act(() => { store.set(currencyRatesAtom, { usd: 0.003 }); });
      expect(screen.queryByText(/USD/)).toBeNull();
      act(() => { store.set(currencyRatesUpdatedAtAtom, Date.now()); });
      expect(screen.getByText('≈ $27.92 USD')).toBeVisible();
      act(() => { store.set(currencyRatesLastErrorAtAtom, Date.now()); });
      expect(screen.queryByText(/USD/)).toBeNull();
    } finally {
      act(() => {
        store.set(currencyRatesAtom, original);
        store.set(currencyRatesUpdatedAtAtom, 0);
        store.set(currencyRatesLastErrorAtAtom, 0);
      });
    }
  });

  it('filters open and closed votes', async () => {
    renderAt(`/trends/dao/${SALE}`);
    fireEvent.click(await screen.findByRole('button', { name: /^Closed/ }));
    expect(within(screen.getByRole('region', { name: 'Proposals' })).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Closed/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows an empty state that leads to creating a vote', async () => {
    mockVotes = [];
    renderAt(`/trends/dao/${SALE}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Create proposal' }));
    expect(await screen.findByRole('heading', { name: 'Create proposal' })).toBeInTheDocument();
  });

  it('keeps practice choices local and teaches both outcomes', async () => {
    mockVotes = [];
    renderAt(`/trends/dao/${SALE}`);
    const demo = within(await screen.findByRole('region', { name: /Practice vote/ }));
    expect(demo.getByText(/No vote is recorded/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Active proposals/ }));
    expect(screen.getByText('No open votes right now.')).toBeVisible();
    fireEvent.click(demo.getByRole('button', { name: 'Try yes' }));
    expect(demo.getByText(/This would pass/)).toBeInTheDocument();
    fireEvent.click(demo.getByRole('button', { name: 'Try no' }));
    expect(demo.getByText(/This would fall short/)).toBeInTheDocument();
    fireEvent.click(demo.getByRole('button', { name: 'Reset practice vote' }));
    expect(demo.queryByText(/This would/)).toBeNull();
  });

  it('keeps the votes it has and offers to load the rest', async () => {
    mockMissing = 1;
    renderAt(`/trends/dao/${SALE}`);
    const proposals = within(await screen.findByRole('region', { name: 'Proposals' }));
    expect(proposals.getAllByRole('listitem')).toHaveLength(2);
    expect(proposals.getByRole('alert')).toHaveTextContent('Some votes could not be loaded.');

    fireEvent.click(proposals.getByRole('button', { name: 'Try again' }));
    expect(retryMissing).toHaveBeenCalledTimes(1);
  });

  it('does not call the DAO empty when none of its votes could be loaded', async () => {
    mockVotes = [];
    mockMissing = 2;
    renderAt(`/trends/dao/${SALE}`);
    expect(await screen.findByText('Some votes could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('No proposals yet.')).toBeNull();
  });

  it('lists the votes of a replaced DAO apart, to open but not to vote on or apply', async () => {
    mockEarlier = {
      replaced: true,
      votes: [
        vote(5, 'passed', 40n * E18, { ChangeDAO: [AK] }),
        vote(4, 'open', 1n * E18, { AddModerator: [AK] }),
      ],
    };
    renderAt(`/trends/dao/${SALE}`);
    const earlier = within(await screen.findByRole('region', { name: 'Earlier votes' }));
    expect(earlier.getByRole('link', { name: 'See result #5' }))
      .toHaveAttribute('href', `/trends/dao/${SALE}/vote/5/ct_vote5`);
    expect(earlier.getByRole('link', { name: 'See result #4' })).toBeInTheDocument();
    expect(earlier.queryByText(/Apply by/)).toBeNull();
  });

  it('shows the contract rules, including the apply window from the DAO', async () => {
    renderAt(`/trends/dao/${SALE}`);
    expect(await screen.findByText('Passes with 55% Yes')).toBeInTheDocument();
    expect(screen.getByText('Open for about 14 days.')).toBeInTheDocument();
    expect(screen.getByText('Apply within about 2 days after it passes.')).toBeInTheDocument();
  });
});

describe('Create proposal', () => {
  const fillPayout = async (amount = '150') => {
    renderAt(`/trends/dao/${SALE}?create=1`);
    fireEvent.click(await screen.findByRole('radio', { name: /^Fund a project/ }));
    fireEvent.change(await screen.findByLabelText('How much AE?'), { target: { value: amount } });
    fireEvent.change(screen.getByLabelText('Who receives the AE?'), { target: { value: AK } });
    fireEvent.change(screen.getByLabelText('Why should token holders say yes?'), { target: { value: 'Fund the meetup' } });
    fireEvent.click(screen.getByRole('button', { name: /Review proposal/ }));
  };

  it('opens the project form from a community without filling payment details', async () => {
    renderAt(`/trends/dao/${SALE}?create=1&kind=payout`);
    expect(await screen.findByRole('radio', { name: /^Fund a project/ })).toBeChecked();
    expect(screen.getByLabelText('How much AE?')).toHaveDisplayValue('');
    expect(screen.getByLabelText('Who receives the AE?')).toHaveDisplayValue('');
  });

  it('uses plain labels per type, not contract names', async () => {
    renderAt(`/trends/dao/${SALE}?create=1`);
    expect(await screen.findByRole('radio', { name: /^Fund an event/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Fund a project/ })).not.toBeChecked();
    expect(screen.queryByRole('radio', { name: /Add a moderator/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Other proposal types' }));
    expect(screen.getByRole('radio', { name: /Add a moderator/ })).toBeInTheDocument();
    expect(screen.queryByText('VotePayoutAmount')).toBeNull();
  });

  it('keeps validation and shows errors next to the fields when connected', async () => {
    mockAccount = AK;
    renderAt(`/trends/dao/${SALE}?create=1`);
    fireEvent.click(await screen.findByRole('button', { name: /Review proposal/ }));
    expect(screen.getByLabelText('Event name')).toHaveFocus();
    expect(screen.getByText('Enter the event name.')).toBeInTheDocument();
    expect(screen.getByText('Enter the city.')).toBeInTheDocument();
    expect(screen.getByText('Pick the event date.')).toBeInTheDocument();
    expect(screen.getByText('Enter an amount.')).toBeInTheDocument();
    expect(screen.getByText('Enter an account address.')).toBeInTheDocument();
    expect(screen.getByText('Tell token holders why.')).toBeInTheDocument();
    expect(screen.getByLabelText('How much AE?')).toHaveAttribute('aria-invalid', 'true');
  });

  it.each([
    ['0.0001', 'Send 0.0001 AE from the community fund'],
    ['1.000000000000000001', 'Send 1.000000000000000001 AE from the community fund'],
    ['1.2345', 'Send 1.2345 AE from the community fund'],
  ])('reviews %s AE as the exact amount that is sent', async (amount, text) => {
    await fillPayout(amount);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('previews a project without an address and requires one before signing', async () => {
    const path = `/trends/dao/${SALE}?create=1&kind=payout`;
    const view = renderAt(path);
    fireEvent.change(await screen.findByLabelText('How much AE?'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Why should token holders say yes?'), {
      target: { value: 'Hire the band' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review proposal/ }));
    expect(await screen.findByText('Add a recipient after connecting')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Connect wallet to create' })).toBeInTheDocument();
    view.unmount();
    mockAccount = AK;
    renderAt(path);
    expect(await screen.findByLabelText('How much AE?')).toHaveValue('150');
    expect(screen.getByLabelText('Why should token holders say yes?')).toHaveValue('Hire the band');
    fireEvent.click(screen.getByRole('button', { name: /Review proposal/ }));
    expect(await screen.findByText('Enter an account address.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use my wallet address' }));
    expect(screen.getByLabelText('Who receives the AE?')).toHaveValue(AK);
    expect(created).toHaveLength(0);
  });

  it('asks for a wallet on review when none is connected', async () => {
    await fillPayout();
    expect(await screen.findByRole('heading', { name: 'Review and create' })).toBeInTheDocument();
    expect(screen.getByText('Send 150 AE from the community fund')).toBeInTheDocument();
    expect(screen.getByText('Creating this vote costs 555 AE')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect wallet to create' })).toBeInTheDocument();
  });

  it('creates the vote after the fee is acknowledged and opens it', async () => {
    mockAccount = AK;
    await fillPayout();
    const submit = await screen.findByRole('button', { name: 'Create proposal · 555 AE' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submit);
    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(created).toEqual([{
      subject: { VotePayoutAmount: [AK, 150n * E18] },
      description: 'Fund the meetup',
      link: '',
    }]);
    // In the DAO that owns this sale, as the account that clicked.
    const scope = { networkId: CONFIG.NETWORK, account: AK, saleAddress: SALE };
    expect(createdVia).toEqual([{ dao: { sale: SALE, signer: AK }, scope }]);
    expect(getSentVote(scope)).toBeUndefined();
  });

  const submit = async () => {
    mockAccount = AK;
    await fillPayout();
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Create proposal · 555 AE' }));
  };
  const submitButton = () => screen.getByRole('button', { name: 'Create proposal · 555 AE' });

  const scopeOf = (account: string) => ({ networkId: CONFIG.NETWORK, account, saleAddress: SALE });
  const SENT = {
    ...scopeOf(AK), contractAddress: 'ct_dao', hash: 'th_sent', nonce: 1, ttl: 170,
  } as SentVote;
  const PENDING: SentVoteOutcome = { state: 'pending' };
  const hold = () => {
    let settle!: (outcome: SentVoteOutcome) => void;
    outcomes = [new Promise((resolve) => { settle = resolve; })];
    return (outcome: SentVoteOutcome) => act(async () => settle(outcome));
  };

  it('keeps looking a sent vote up until it is confirmed, and only then opens it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    outcomes = [PENDING, PENDING, CREATED];
    await submit();

    expect(await screen.findByText('Sent, not confirmed yet')).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(lookups).toHaveLength(3);
    expect(created).toHaveLength(1);
  });

  it('still blocks a second payment after leaving the form and coming back', async () => {
    const settle = hold();
    await submit();
    await screen.findByText('Sent, not confirmed yet');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create proposal' }));
    expect(await screen.findByText('Sent, not confirmed yet')).toBeInTheDocument();

    await settle(CREATED);
    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(created).toHaveLength(1);
  });

  it('only refreshes the list when the form was closed before the vote was mined', async () => {
    const settle = hold();
    await submit();
    await screen.findByText('Sent, not confirmed yet');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await settle(CREATED);

    expect(invalidated).toEqual([['dao-votes', SALE]]);
    expect(screen.queryByText('vote page')).toBeNull();
    expect(getSentVote(SENT)).toBeUndefined();
  });

  it('does not pull the user back from another page, and finds the vote out on return', async () => {
    const settle = hold();
    await submit();
    await screen.findByText('Sent, not confirmed yet');
    fireEvent.click(screen.getByRole('link', { name: 'leave' }));

    await settle(CREATED);

    expect(screen.getByText('another page')).toBeInTheDocument();
    expect(getSentVote(SENT)).toEqual(SENT);
  });

  it('keeps a vote that was signed after leaving the page', async () => {
    let sign!: () => void;
    signature = new Promise((resolve) => { sign = resolve; });
    await submit();
    fireEvent.click(screen.getByRole('link', { name: 'leave' }));

    await act(async () => sign());

    expect(screen.getByText('another page')).toBeInTheDocument();
    expect(getSentVote(SENT)).toEqual(SENT);
  });

  it('picks a sent vote up again after a reload', async () => {
    mockAccount = AK;
    saveSentVote(SENT);
    const settle = hold();
    renderAt(`/trends/dao/${SALE}?create=1`);
    expect(await screen.findByText('Sent, not confirmed yet')).toBeInTheDocument();

    await settle(CREATED);

    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(created).toEqual([]);
  });

  it('does not hold up another account', async () => {
    saveSentVote({ ...SENT, account: 'ak_other' });
    await submit();

    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(getSentVote(scopeOf('ak_other'))).toBeDefined();
  });

  it.each([
    ['the contract reverted it', 'ADD_VOTE_TOKEN_HOLDER_MISSMATCH', 'You need more tokens to create a vote here.'],
    ['it expired', VOTE_EXPIRED, 'The vote was not confirmed in time, so nothing was paid.'],
    ['another transaction replaced it', VOTE_REPLACED, 'Another transaction from your account took its place'],
  ])('allows another try once %s', async (_, code, message) => {
    outcomes = [{ state: 'failed', error: new Error(code) }, CREATED];
    await submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(getSentVote(SENT)).toBeUndefined();
    expect(submitButton()).toBeEnabled();

    fireEvent.click(submitButton());
    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(created).toHaveLength(2);
  });

  it('closes the form when the created vote cannot be told, so it is not sent again', async () => {
    outcomes = [{ state: 'created' }];
    await submit();

    expect(await screen.findByRole('region', { name: 'Proposals' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Review and create' })).toBeNull();
  });

  it('funds an event: the event rides at the top of the description', async () => {
    mockAccount = AK;
    renderAt(`/trends/dao/${SALE}?create=1`);
    fireEvent.change(await screen.findByLabelText('Event name'), { target: { value: 'Superhero Meetup' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Sofia' } });
    fireEvent.change(screen.getByLabelText('Event date'), { target: { value: '2099-03-14' } });
    fireEvent.change(screen.getByLabelText('How much AE?'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Who receives the AE?'), { target: { value: AK } });
    fireEvent.change(screen.getByLabelText('Why should token holders say yes?'), { target: { value: 'Venue and snacks' } });
    fireEvent.click(screen.getByRole('button', { name: /Review proposal/ }));
    const action = 'Send 150 AE from the community fund for the event';
    expect(await screen.findByText(action)).toBeInTheDocument();
    expect(screen.getByText(/Superhero Meetup · Sofia · /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Create proposal · 555 AE' }));
    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(created).toEqual([{
      subject: { VotePayoutAmount: [AK, 150n * E18] },
      description: 'Event: Superhero Meetup | Sofia | 2099-03-14\nVenue and snacks',
      link: '',
    }]);
  });

  const fillChangeDao = async () => {
    renderAt(`/trends/dao/${SALE}?create=1`);
    fireEvent.click(await screen.findByRole('button', { name: 'Other proposal types' }));
    fireEvent.click(await screen.findByRole('radio', { name: /^Move to a new DAO/ }));
    fireEvent.change(screen.getByLabelText('Address of the new DAO'), { target: { value: DAO } });
    fireEvent.change(screen.getByLabelText('Why should token holders say yes?'), { target: { value: 'Better rules' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review proposal' }));
  };

  it('reviews a move to a new DAO once that contract can take over', async () => {
    canReplaceDao.mockResolvedValue(true);
    await fillChangeDao();
    expect(await screen.findByRole('heading', { name: 'Review and create' })).toBeInTheDocument();
    expect(canReplaceDao).toHaveBeenCalledWith(expect.objectContaining({ sale: SALE }), SALE, DAO);
  });

  it('checks the new DAO again on submit, for the DAO that is paid', async () => {
    mockAccount = AK;
    canReplaceDao.mockResolvedValue(true);
    ensureReplacement.mockRejectedValueOnce(new Error(DAO_INCOMPATIBLE));
    await fillChangeDao();
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(submitButton());
    expect(await screen.findByRole('alert')).toHaveTextContent("This contract can't work as this token's DAO.");
    expect(created).toEqual([]);

    fireEvent.click(submitButton());
    expect(await screen.findByText('vote page')).toBeInTheDocument();
    expect(ensureReplacement.mock.calls[1]).toEqual([createdVia[0].dao, SALE, created[0]]);
  });

  it('stops before the fee when the new DAO could not take over', async () => {
    canReplaceDao.mockResolvedValue(false);
    await fillChangeDao();
    expect(await screen.findByText("This contract can't work as this token's DAO.")).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Review and create' })).toBeNull();
  });

  it('can check the new DAO again after the node could not be reached', async () => {
    canReplaceDao.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(true);
    await fillChangeDao();
    expect(await screen.findByText(/Couldn't check this contract/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review proposal' }));
    expect(await screen.findByRole('heading', { name: 'Review and create' })).toBeInTheDocument();
  });

  it('ignores the answer about an address that was edited meanwhile', async () => {
    let answer!: (compatible: boolean) => void;
    canReplaceDao.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await fillChangeDao();
    expect(await screen.findByRole('button', { name: 'Checking…' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Address of the new DAO'), { target: { value: SALE } });
    await act(async () => answer(true));
    expect(screen.queryByRole('heading', { name: 'Review and create' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Review proposal' })).toBeEnabled();
  });

  it('can go back and edit without losing the details', async () => {
    await fillPayout();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    await waitFor(() => expect(screen.getByLabelText('How much AE?')).toHaveValue('150'));
  });

  it('stays on review and says why when the contract refuses the vote', async () => {
    mockAccount = AK;
    createError = new Error('Invocation failed: "ADD_VOTE_TOKEN_HOLDER_MISSMATCH"');
    await fillPayout();
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Create proposal · 555 AE' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('You need more tokens to create a vote here.');
    expect(screen.getByRole('heading', { name: 'Review and create' })).toBeInTheDocument();
    expect(screen.queryByText('vote page')).toBeNull();
  });
});
