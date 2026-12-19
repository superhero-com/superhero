import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { GovernanceApi } from '@/api/governance';
import { useGovernance } from '../useGovernance';

const HEIGHT = 1000;
// The app's polled height; null until its first poll.
let liveHeight: number | null;

function pollRow(id: number, poll: string, closeHeight: number | null) {
  return {
    id, poll, closeHeight, totalStake: '0', voteCount: 1, delegationCount: 0, score: 0,
  };
}

const OPEN = [pollRow(1, 'ct_open', 2000), pollRow(5, 'ct_open_ended', null)];
// The same contract registered twice, as on mainnet.
const CLOSED = [pollRow(2, 'ct_dup', 500), pollRow(3, 'ct_dup', 500), pollRow(4, 'ct_other', 400)];

vi.mock('../useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: 'ak_test',
    currentBlockHeight: liveHeight,
    sdk: { getContext: () => ({}), getHeight: async () => HEIGHT },
  }),
}));

vi.mock('@aeternity/aepp-sdk', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Contract: {
    initialize: async () => ({
      polls: async () => ({
        decodedResult: new Map([1, 2, 3, 4, 5].map((id) => [BigInt(id), { title: `Poll ${id}` }])),
      }),
    }),
  },
}));

vi.mock('@/api/governance', () => ({
  GovernanceApi: {
    getPollOrdering: vi.fn(),
  },
}));

function renderPolls(status: 'all' | 'open' | 'closed', search = '') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook((props: { search: string }) => useGovernance().usePolls({ status, ...props }), {
    initialProps: { search },
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

// `closed` of the lists whose requests fail.
let down: boolean[];

beforeEach(() => {
  liveHeight = HEIGHT;
  down = [];
  vi.mocked(GovernanceApi.getPollOrdering).mockImplementation(async (closed = false) => {
    if (down.includes(closed)) throw new Error('Governance request failed: 503');
    return { ordering: [], data: (closed ? CLOSED : OPEN) as any };
  });
});

describe('useGovernance().usePolls', () => {
  it('merges open and closed polls for "all", listing each poll contract once', async () => {
    const { result } = renderPolls('all');
    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(result.current.data!.map((p) => [p.poll, p.status])).toEqual([
      ['ct_open', 'open'],
      ['ct_open_ended', 'open'],
      ['ct_dup', 'closed'],
      ['ct_other', 'closed'],
    ]);
  });

  it('filters by title on the client, without refetching per keystroke', async () => {
    const { result, rerender } = renderPolls('closed', '  POLL 4 ');
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.map((p) => p.title)).toEqual(['Poll 4']);

    rerender({ search: '' });

    expect(result.current.data!.map((p) => p.title)).toEqual(['Poll 2', 'Poll 4']);
    expect(GovernanceApi.getPollOrdering).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['closed', true, ['ct_open', 'ct_open_ended']],
    ['open', false, ['ct_dup', 'ct_other']],
  ])('keeps the other list, with an error, when the %s one fails', async (_name, closed, kept) => {
    down = [closed];
    const { result } = renderPolls('all');
    await waitFor(() => expect(result.current.error).not.toBeNull());

    expect(result.current.isPending).toBe(false);
    expect(result.current.data!.map((p) => p.poll)).toEqual(kept);

    down = [];
    await act(async () => { await result.current.refetch(); });

    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.data).toHaveLength(4);
    // The list that loaded was not requested again.
    expect(GovernanceApi.getPollOrdering).toHaveBeenCalledTimes(3);
  });

  it('reports a failed load when neither list arrives', async () => {
    down = [false, true];
    const { result } = renderPolls('all');
    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(result.current.data).toBeUndefined();
    expect(result.current.error).not.toBeNull();
  });

  it('closes a poll when the live height reaches its close height, without refetching', async () => {
    const { result, rerender } = renderPolls('open');
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data![0].status).toBe('open');

    liveHeight = 2000;
    rerender({ search: '' });

    expect(result.current.data!.map((p) => [p.poll, p.status])).toEqual([
      ['ct_open', 'closed'], ['ct_open_ended', 'open'],
    ]);
    expect(GovernanceApi.getPollOrdering).toHaveBeenCalledTimes(1);
  });

  it('uses the height read with the registry until the live one arrives', async () => {
    liveHeight = null;
    const { result } = renderPolls('all');
    await waitFor(() => expect(result.current.data).toHaveLength(4));

    expect(result.current.data!.map((p) => p.status)).toEqual(['open', 'open', 'closed', 'closed']);
  });

  it('gives a poll without a close height no end date', async () => {
    const { result } = renderPolls('open');
    await waitFor(() => expect(result.current.data).toBeDefined());

    const [bounded, openEnded] = result.current.data!;
    expect(bounded.endDate).toBeInstanceOf(Date);
    expect(openEnded.endDate).toBeUndefined();
  });
});
