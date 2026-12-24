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

const entry = (poll: string, title: string, closeHeight?: number, isListed = true) => ({
  poll, title, is_listed: isListed, close_height: closeHeight && BigInt(closeHeight),
});

const REGISTRY = new Map([
  [1n, entry('ct_open', 'Poll 1', 2000)],
  // The same contract registered twice, as on mainnet.
  [2n, entry('ct_dup', 'Poll 2', 500)],
  [3n, entry('ct_dup', 'Poll 2', 500)],
  [4n, entry('ct_other', 'Poll 4', 400)],
  [5n, entry('ct_open_ended', 'Poll 5')],
  [6n, entry('ct_unlisted', 'Poll 6', 2000, false)],
]);
const readRegistry = vi.fn();

const OPEN_COUNTS = [{ poll: 'ct_open', voteCount: 1 }, { poll: 'ct_open_ended', voteCount: 5 }];
const CLOSED_COUNTS = [{ poll: 'ct_dup', voteCount: 2 }, { poll: 'ct_other', voteCount: 4 }];

vi.mock('../useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: 'ak_test',
    currentBlockHeight: liveHeight,
    sdk: { getContext: () => ({}), getHeight: async () => HEIGHT },
  }),
}));

vi.mock('@aeternity/aepp-sdk', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Contract: { initialize: async () => ({ polls: () => readRegistry() }) },
}));

vi.mock('@/api/governance', () => ({
  GovernanceApi: {
    getPollOrdering: vi.fn(),
  },
}));

type Params = { status: 'all' | 'open' | 'closed'; search?: string };

function renderPolls(params: Params) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook((props: Params) => useGovernance().usePolls(props), {
    initialProps: params,
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { ...hook, client };
}

type Polls = ReturnType<typeof renderPolls>['result'];
const addresses = (result: Polls) => result.current.data!.map(({ poll }) => poll);
const counts = (result: Polls) => result.current.data!.map(({ voteCount }) => voteCount);

// `closed` of the lists whose requests fail.
let down: boolean[];
// What the answer for a list waits for, by `closed`.
let held: Map<boolean, Promise<void>>;

function holdAnswer(closed: boolean) {
  let answer!: () => void;
  held.set(closed, new Promise<void>((resolve) => { answer = resolve; }));
  return answer;
}

beforeEach(() => {
  liveHeight = HEIGHT;
  down = [];
  held = new Map();
  readRegistry.mockReset().mockResolvedValue({ decodedResult: REGISTRY });
  vi.mocked(GovernanceApi.getPollOrdering).mockReset();
  vi.mocked(GovernanceApi.getPollOrdering).mockImplementation(async (closed = false) => {
    await held.get(closed);
    if (down.includes(closed)) throw new Error('Governance request failed: 503');
    return { ordering: [], data: (closed ? CLOSED_COUNTS : OPEN_COUNTS) as any };
  });
});

describe('useGovernance().usePolls', () => {
  it('lists each listed poll contract once, open ones first, then the newest', async () => {
    const { result } = renderPolls({ status: 'all' });
    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(result.current.data!.map((p) => [p.id, p.poll, p.status])).toEqual([
      [5, 'ct_open_ended', 'open'],
      [1, 'ct_open', 'open'],
      [4, 'ct_other', 'closed'],
      [2, 'ct_dup', 'closed'],
    ]);
  });

  it('lists closed polls before the governance server answers, then adds vote counts in place', async () => {
    const answer = holdAnswer(true);
    const { result, rerender } = renderPolls({ status: 'all' });
    await waitFor(() => expect(counts(result)).toEqual([5, 1, undefined, undefined]));
    expect(result.current.isPending).toBe(false);

    rerender({ status: 'closed' });
    expect(addresses(result)).toEqual(['ct_other', 'ct_dup']);

    answer();
    await waitFor(() => expect(counts(result)).toEqual([4, 2]));
    expect(addresses(result)).toEqual(['ct_other', 'ct_dup']);
  });

  it('hides a poll the server left out as soon as the list it belongs in arrives', async () => {
    readRegistry.mockResolvedValue({
      decodedResult: new Map([
        ...REGISTRY,
        [7n, entry('ct_unverified_open', 'Poll 7', 2000)],
        [8n, entry('ct_unverified_closed', 'Poll 8', 500)],
      ]),
    });
    const answerOpen = holdAnswer(false);
    const answerClosed = holdAnswer(true);
    const { result } = renderPolls({ status: 'all' });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(addresses(result)).toEqual([
      'ct_unverified_open', 'ct_open_ended', 'ct_open', 'ct_unverified_closed', 'ct_other', 'ct_dup',
    ]);

    answerOpen();
    await waitFor(() => expect(addresses(result)).toEqual([
      'ct_open_ended', 'ct_open', 'ct_unverified_closed', 'ct_other', 'ct_dup',
    ]));

    answerClosed();
    await waitFor(() => expect(addresses(result)).toEqual([
      'ct_open_ended', 'ct_open', 'ct_other', 'ct_dup',
    ]));
  });

  it('filters by status and title without another request', async () => {
    const { result, rerender } = renderPolls({ status: 'closed', search: '  POLL 4 ' });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(addresses(result)).toEqual(['ct_other']);

    rerender({ status: 'closed', search: '' });
    expect(addresses(result)).toEqual(['ct_other', 'ct_dup']);

    rerender({ status: 'open', search: '' });
    expect(addresses(result)).toEqual(['ct_open_ended', 'ct_open']);
    expect(readRegistry).toHaveBeenCalledTimes(1);
    expect(GovernanceApi.getPollOrdering).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['closed', true, [5, 1, undefined, undefined]],
    ['open', false, [undefined, undefined, 4, 2]],
  ])('keeps every poll and the other counts when the %s ones fail', async (_name, closed, kept) => {
    down = [closed];
    const { result } = renderPolls({ status: 'all' });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    await waitFor(() => expect(counts(result)).toEqual(kept));

    down = [];
    await act(async () => { await result.current.refetch(); });

    await waitFor(() => expect(counts(result)).toEqual([5, 1, 4, 2]));
    expect(result.current.error).toBeNull();
    // What had loaded was not requested again.
    expect(GovernanceApi.getPollOrdering).toHaveBeenCalledTimes(3);
    expect(readRegistry).toHaveBeenCalledTimes(1);
  });

  it('keeps loaded counts when their refresh fails, and reports it until a retry succeeds', async () => {
    const { result, client } = renderPolls({ status: 'all' });
    await waitFor(() => expect(counts(result)).toEqual([5, 1, 4, 2]));

    down = [false, true];
    await act(async () => { await client.invalidateQueries({ queryKey: ['governance', 'polls'] }); });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(counts(result)).toEqual([5, 1, 4, 2]);

    down = [];
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(counts(result)).toEqual([5, 1, 4, 2]);
  });

  it('reports failed counts only where their polls are on screen', async () => {
    down = [false];
    const { result, rerender } = renderPolls({ status: 'all' });
    await waitFor(() => expect(result.current.error).not.toBeNull());

    rerender({ status: 'closed' });
    await waitFor(() => expect(counts(result)).toEqual([4, 2]));
    expect(result.current.error).toBeNull();

    rerender({ status: 'open' });
    expect(result.current.error).not.toBeNull();
  });

  it('reports a failed load when the registry cannot be read, and recovers on retry', async () => {
    readRegistry.mockRejectedValueOnce(new Error('Node is unavailable'));
    const { result } = renderPolls({ status: 'all' });
    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(result.current.data).toBeUndefined();
    expect(result.current.error).not.toBeNull();

    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(counts(result)).toEqual([5, 1, 4, 2]));
    expect(result.current.error).toBeNull();
  });

  it('closes a poll when the live height reaches its close height, without refetching', async () => {
    const { result, rerender } = renderPolls({ status: 'open' });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(addresses(result)).toEqual(['ct_open_ended', 'ct_open']);

    liveHeight = 2000;
    rerender({ status: 'open' });

    expect(addresses(result)).toEqual(['ct_open_ended']);
    expect(readRegistry).toHaveBeenCalledTimes(1);
  });

  it('keeps the vote count of a poll that closes while the page is open', async () => {
    const { result, rerender } = renderPolls({ status: 'closed' });
    await waitFor(() => expect(counts(result)).toEqual([4, 2]));

    liveHeight = 2000;
    rerender({ status: 'closed' });

    expect(result.current.data!.map(({ poll, voteCount }) => [poll, voteCount])).toEqual([
      ['ct_other', 4], ['ct_dup', 2], ['ct_open', 1],
    ]);
  });

  it('uses the height read with the registry until the live one arrives', async () => {
    liveHeight = null;
    const { result } = renderPolls({ status: 'all' });
    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(result.current.data!.map((p) => p.status)).toEqual(['open', 'open', 'closed', 'closed']);
  });

  it('gives a poll without a close height no end date', async () => {
    const { result } = renderPolls({ status: 'open' });
    await waitFor(() => expect(result.current.data).toBeDefined());

    const [openEnded, bounded] = result.current.data!;
    expect(openEnded.endDate).toBeUndefined();
    expect(bounded.endDate).toBeInstanceOf(Date);
  });
});
