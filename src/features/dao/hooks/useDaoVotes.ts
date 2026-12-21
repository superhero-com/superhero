import {
  QueryKey, useMutation, useQuery, useQueryClient,
} from '@tanstack/react-query';
import type { AeSdkBase, Encoded } from '@aeternity/aepp-sdk';
import {
  DAO, initDAO, initDAOVote, VoteState,
} from 'bctsl-sdk';
import { useAeSdk } from '@/hooks/useAeSdk';
import { saleDao } from '../utils/saleDao';
import { DaoVoteStatus, voteStatus } from '../utils/voteRules';

export interface DaoVoteItem {
  id: bigint;
  address: Encoded.ContractAddress;
  applied: boolean;
  state: VoteState;
}

type DaoVoteEntry = [id: bigint, listing: [applied: boolean, address: Encoded.ContractAddress]];

// Every DAO counts its votes from 0, so after a replacement another vote can have the same id.
const isVoteOf = ([id, [, address]]: DaoVoteEntry, vote: DaoVoteItem) => (
  id === vote.id && address === vote.address
);

export interface DaoVotesData {
  voteTimeout: number;
  tokenSupply?: bigint;
  /** Newest first. */
  votes: DaoVoteItem[];
  /** Votes that could not be read, to be retried on their own. */
  missing: DaoVoteEntry[];
}

export interface DaoVoteWithStatus extends DaoVoteItem {
  status: DaoVoteStatus;
}

export const daoVotesQueryKey = (saleAddress?: string) => ['dao-votes', saleAddress] as const;

// A DAO with many votes would otherwise flood the node, which then fails some of the reads.
const READS_AT_ONCE = 5;

const newestFirst = (votes: DaoVoteItem[]) => [...votes].sort((a, b) => Number(b.id - a.id));

async function readVotes(sdk: AeSdkBase, entries: DaoVoteEntry[]) {
  const votes: DaoVoteItem[] = [];
  const missing: DaoVoteEntry[] = [];
  for (let i = 0; i < entries.length; i += READS_AT_ONCE) {
    const batch = entries.slice(i, i + READS_AT_ONCE);
    // eslint-disable-next-line no-await-in-loop -- one batch after another is the point
    const results = await Promise.allSettled(batch.map(async ([id, [applied, address]]) => ({
      id, address, applied, state: await (await initDAOVote(sdk, address, id)).state(),
    })));
    results.forEach((result, j) => {
      if (result.status === 'fulfilled') votes.push(result.value);
      else missing.push(batch[j]);
    });
  }
  return { votes: newestFirst(votes), missing };
}

/** Reads the votes of a DAO, with dry-runs only: no wallet needed. */
export async function fetchDaoVotes(sdk: AeSdkBase, dao: DAO): Promise<DaoVotesData> {
  const daoState = await dao.state();
  const entries = Array.from(daoState.votes.entries());
  const read = await readVotes(sdk, entries);

  // Turnout is measured against the token supply.
  let tokenSupply: bigint | undefined;
  if (entries.length) {
    const token = await dao.tokenContractInstance();
    tokenSupply = (await token.total_supply()).decodedResult as bigint;
  }

  return { voteTimeout: Number(daoState.vote_timeout), tokenSupply, ...read };
}

export function withStatus(
  data: DaoVotesData | undefined,
  height: number | null | undefined,
): DaoVoteWithStatus[] {
  if (!data || height == null) return [];
  return data.votes.map((vote) => ({
    ...vote,
    status: voteStatus({
      voteState: vote.state,
      applied: vote.applied,
      height,
      voteTimeout: data.voteTimeout,
      tokenSupply: data.tokenSupply,
    }),
  }));
}

/**
 * Close heights of the votes still open at `height`, newest first. Vote ids follow creation order
 * and every vote of a DAO runs equally long, so close heights never decrease with the id: the walk
 * stops at the first closed vote instead of reading them all.
 */
export async function fetchOpenVoteCloseHeights(
  sdk: AeSdkBase,
  saleAddress: Encoded.ContractAddress,
  height: number,
): Promise<number[]> {
  const dao = await saleDao(sdk, saleAddress);
  const newest = Array.from((await dao.state()).votes.entries()).sort(([a], [b]) => Number(b - a));
  const closes: number[] = [];
  for (let i = 0; i < newest.length; i += 1) {
    const [id, [, address]] = newest[i];
    // eslint-disable-next-line no-await-in-loop -- sequential: stop at the first closed vote
    const { decodedResult } = await (await initDAOVote(sdk, address, id)).contract.close_height();
    const close = Number(decodedResult);
    if (close <= height) break;
    closes.push(close);
  }
  return closes;
}

/** Open votes of a token's DAO, for the count on the token page's Voting tab. */
export function useDaoOpenVoteCount(saleAddress?: string): number {
  const { staticAeSdk, currentBlockHeight } = useAeSdk();
  const { data } = useQuery({
    queryKey: [...daoVotesQueryKey(saleAddress), 'open'],
    queryFn: () => fetchOpenVoteCloseHeights(
      staticAeSdk,
      saleAddress as Encoded.ContractAddress,
      currentBlockHeight as number,
    ),
    enabled: !!staticAeSdk && !!saleAddress?.startsWith('ct_') && currentBlockHeight != null,
    staleTime: 60_000,
    retry: 1,
  });
  if (!data || currentBlockHeight == null) return 0;
  return data.filter((close) => currentBlockHeight < close).length;
}

function useVotesOf(queryKey: QueryKey, enabled: boolean, getDao: () => Promise<DAO>) {
  const { staticAeSdk, currentBlockHeight } = useAeSdk();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: async () => fetchDaoVotes(staticAeSdk, await getDao()),
    enabled: !!staticAeSdk && enabled,
    staleTime: 60_000,
    retry: 1,
  });
  const retryMissing = useMutation({
    mutationFn: () => readVotes(staticAeSdk, query.data?.missing ?? []),
    onSuccess: ({ votes: found }) => queryClient.setQueryData<DaoVotesData>(queryKey, (data) => {
      if (!data) return data;
      // The list may have been read again meanwhile: only what is still missing from it is added.
      const added = found.filter((vote) => data.missing.some((entry) => isVoteOf(entry, vote)));
      return {
        ...data,
        votes: newestFirst([...data.votes, ...added]),
        missing: data.missing.filter((entry) => !added.some((vote) => isVoteOf(entry, vote))),
      };
    }),
  });
  const votes = withStatus(query.data, currentBlockHeight);

  return {
    ...query,
    votes,
    openCount: votes.filter((v) => v.status === 'open').length,
    missingCount: query.data?.missing.length ?? 0,
    retryMissing: () => retryMissing.mutate(),
    retryingMissing: retryMissing.isPending,
    currentBlockHeight,
  };
}

/** All votes of a token's DAO with their status, for the DAO page and the token page tab. */
export function useDaoVotes(saleAddress?: string) {
  const { staticAeSdk } = useAeSdk();
  return useVotesOf(
    daoVotesQueryKey(saleAddress),
    !!saleAddress?.startsWith('ct_'),
    () => saleDao(staticAeSdk, saleAddress as Encoded.ContractAddress),
  );
}

/**
 * Votes of the DAO the token was created with, once another one owns the sale: voters may still
 * have tokens in them. Only that first DAO is known, so a second replacement hides the one between.
 */
export function useEarlierDaoVotes(saleAddress?: string, originalDao?: string) {
  const { staticAeSdk } = useAeSdk();
  const { data: currentDao } = useQuery({
    queryKey: [...daoVotesQueryKey(saleAddress), 'dao'],
    queryFn: async () => (
      (await saleDao(staticAeSdk, saleAddress as Encoded.ContractAddress)).address
    ),
    enabled: !!staticAeSdk && !!originalDao && !!saleAddress?.startsWith('ct_'),
    staleTime: 60_000,
    retry: 1,
  });
  const replaced = !!originalDao && !!currentDao && currentDao !== originalDao;
  return {
    ...useVotesOf(
      [...daoVotesQueryKey(saleAddress), 'earlier', originalDao],
      replaced,
      () => initDAO(staticAeSdk, originalDao as Encoded.ContractAddress),
    ),
    replaced,
  };
}
