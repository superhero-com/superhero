// The dangerous-scheme literals below (javascript:/data:) are URL-scheme regression-test
// fixtures, not real navigations — disabling the (correct, in production code) no-script-url
// lint rule for this file only.
/* eslint-disable no-script-url */
import React from 'react';
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import GovernanceVote from '../GovernanceVote';

const POLL_ADDRESS = 'ct_1PnNLieJHnXKX3MShkSAMX9gcNgYEhxzqYqpQcqgFp75sWNWX';

function renderGovernanceVote() {
  const client = new QueryClient();
  client.setQueryData(['profile-images-config'], { enabled: false });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GovernanceVote pollId={POLL_ADDRESS} setActiveTab={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let mockCloseHeight: number | undefined = 200;
let mockHeight: number | null = 100;

function makePoll(link: string) {
  return {
    pollState: {
      metadata: {
        title: 'Should we do the thing?',
        description: 'A poll description.',
        link,
      },
      vote_options: { 2: 'Yes', 7: 'No' },
      close_height: mockCloseHeight,
      author: 'ak_2CQXoTZR9Le3T9GkQPjuBSNSKw6NUFXk1cEsHXaBWmJyPnPYSA',
    },
  };
}

const mockSubmit = vi.fn();
let mockAccount: string | undefined;
let mockMyVote: number | null | undefined;
let mockPollError: Error | undefined;
let mockResults: {
  options: { value: number; votes: number; percentageOfTotal: number; optionStake: string }[];
  totalVotes: number;
} | undefined;

vi.mock('@/components/ConnectWalletButton', () => ({ ConnectWalletButton: () => <button type="button">Connect wallet</button> }));

let mockPollLink = 'https://example.com/proposal';

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ activeAccount: mockAccount, currentBlockHeight: mockHeight }),
  useAccount: () => ({ decimalBalance: undefined }),
  useGovernance: () => ({
    usePoll: () => ({ data: makePoll(mockPollLink), error: mockPollError }),
    usePollResults: () => ({ data: mockResults, error: mockPollError }),
    useMyVote: () => ({ data: mockMyVote }),
    useSubmitVote: () => ({ mutateAsync: mockSubmit }),
    useRevokeVote: () => ({ mutate: vi.fn() }),
    useDelegation: () => ({ data: undefined }),
    useDelegators: () => ({ data: [] }),
  }),
}));

describe('GovernanceVote (scheme-validated poll link)', () => {
  it('renders a javascript: poll link as inert (no javascript: href in the DOM)', () => {
    mockPollLink = 'javascript:alert(1)';
    renderGovernanceVote();

    // No anchor pointing at the poll link should exist at all — the payload is unsafe and the
    // link section is not rendered.
    expect(document.body.innerHTML).not.toContain('javascript:alert');
    const anchors = Array.from(document.querySelectorAll('a'));
    expect(anchors.every((a) => !(a.getAttribute('href') ?? '').toLowerCase().startsWith('javascript:'))).toBe(true);
  });

  it('renders a data:text/html poll link as inert', () => {
    mockPollLink = 'data:text/html,<script>alert(1)</script>';
    renderGovernanceVote();
    expect(document.body.innerHTML).not.toContain('data:text/html');
  });

  it('renders a whitespace-obfuscated javascript: poll link as inert', () => {
    mockPollLink = 'java\tscript:alert(1)';
    renderGovernanceVote();
    expect(document.body.innerHTML).not.toContain('javascript:alert');
  });

  it('renders a legitimate https poll link with rel="noopener noreferrer"', () => {
    mockPollLink = 'https://example.com/proposal';
    renderGovernanceVote();

    const anchor = screen.getByText('https://example.com/proposal').closest('a');
    expect(anchor).toHaveAttribute('href', 'https://example.com/proposal');
    expect(anchor).toHaveAttribute('rel', 'noopener noreferrer');
    expect(anchor).toHaveAttribute('target', '_blank');
  });
});

describe('GovernanceVote ballot and weighted results', () => {
  beforeEach(() => {
    mockSubmit.mockReset().mockResolvedValue(undefined);
    mockAccount = 'ak_test';
    mockCloseHeight = 200;
    mockHeight = 100;
    mockMyVote = null;
    mockPollError = undefined;
    mockResults = {
      totalVotes: 10,
      options: [
        {
          value: 2, votes: 4, percentageOfTotal: 1.58, optionStake: '1000000000000000000',
        },
        {
          value: 7, votes: 6, percentageOfTotal: 98.42, optionStake: '62000000000000000000',
        },
      ],
    };
  });

  it('shows AE-weighted percentages, independently of voter headcount', () => {
    renderGovernanceVote();
    expect(screen.getByRole('progressbar', { name: 'Yes' })).toHaveAttribute('aria-valuenow', '1.58');
    expect(screen.getByRole('progressbar', { name: 'No' })).toHaveAttribute('aria-valuenow', '98.42');
    expect(screen.getByText('4 voters')).toBeInTheDocument();
    expect(screen.queryByText('40%')).not.toBeInTheDocument();
  });

  it('requires explicit submission and sends the contract option ID', async () => {
    renderGovernanceVote();
    expect(screen.getByRole('button', { name: 'Submit vote' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    expect(mockSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Submit vote' }));
    await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith({
      pollAddress: POLL_ADDRESS,
      option: 7,
    }));
    expect(await screen.findByRole('status')).toHaveTextContent('Your vote is recorded');
  });

  it('marks the account\'s vote and lets it be revoked', () => {
    mockMyVote = 7;
    renderGovernanceVote();
    expect(screen.getByLabelText('Your vote is recorded')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke Vote' })).toBeEnabled();
  });

  it('keeps the poll on screen when only its refresh fails', () => {
    mockPollError = new Error('503');
    renderGovernanceVote();
    expect(screen.getByRole('heading', { name: 'Should we do the thing?' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Updates are unavailable.');
  });

  it('prevents voting at the closing height', () => {
    mockCloseHeight = 100;
    renderGovernanceVote();
    expect(screen.queryByRole('button', { name: 'Submit vote' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('says neither open nor closed until the block height is known', () => {
    mockHeight = null;
    renderGovernanceVote();
    expect(screen.getByRole('heading', { name: 'Should we do the thing?' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Yes' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByText('Active')).not.toBeInTheDocument();
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cast Your Vote' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('needs no block height to open a poll without an end date', () => {
    mockHeight = null;
    mockCloseHeight = undefined;
    renderGovernanceVote();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeEnabled();
  });

  it('keeps a rejected vote editable and reports the failure', async () => {
    mockSubmit.mockRejectedValue(new Error('Wallet rejected'));
    renderGovernanceVote();
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit vote' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit vote' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeChecked();
  });
});
