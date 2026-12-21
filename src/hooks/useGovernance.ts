import {
  QueryKey, useMutation, useQueries, useQuery, useQueryClient,
} from '@tanstack/react-query';
import { Contract, Encoded } from '@aeternity/aepp-sdk';
import { GovernanceApi, PollOverviewResponse } from '../api/governance';
import { useAeSdk } from './useAeSdk';
import { CONFIG } from '../config';
import REGISTRY_WITH_EVENTS_ACI from '../api/GovernanceRegistryACI.json';
import GOVERNANCE_POLL_ACI from '../api/GovernancePollACI.json';
import { track } from '../lib/journey';
import { pinSigner } from '../utils/pinSigner';

type VoteParams = { pollAddress: Encoded.ContractAddress; option: number };

// One request serves a poll's details and its results.
const pollOverview = (id?: Encoded.ContractAddress) => ({
  queryKey: ['governance', 'poll', id],
  queryFn: () => GovernanceApi.getPollOverview(id!),
  enabled: !!id,
  staleTime: 1 * 60 * 1000, // 1 minute
});

// Shape results for UI consumption
const pollResults = (overview: PollOverviewResponse) => {
  const voteOptions: Record<string, string> = overview.pollState.vote_options || {};
  const options = [...overview.stakesForOption || []]
    .sort((a, b) => Number(a.option) - Number(b.option))
    .map((opt) => ({
      value: Number(opt.option),
      label: voteOptions[String(opt.option)] ?? `Option ${opt.option}`,
      votes: Array.isArray(opt.votes) ? opt.votes.length : 0,
      percentageOfTotal: Number(opt.percentageOfTotal),
      optionStake: opt.optionStake,
    }));

  return {
    options,
    totalVotes: overview.voteCount || 0,
    totalStake: overview.totalStake,
    percentOfTotalSupply: overview.percentOfTotalSupply,
  } as const;
};

export const useGovernance = () => {
  const { activeAccount: activeAccountUntyped, sdk, currentBlockHeight } = useAeSdk();
  const queryClient = useQueryClient();

  const activeAccount = activeAccountUntyped as Encoded.AccountAddress;

  // Polls list (titles from the registry contract, ordering and metrics from the backend)
  const usePolls = (params: { status: 'all' | 'open' | 'closed'; search?: string }) => {
    const registry = useQuery({
      queryKey: ['governance', 'registry'],
      queryFn: async () => {
        const [{ decodedResult: polls }, height] = await Promise.all([
          Contract.initialize<{
            polls:() => Map<bigint, {
              close_height: bigint;
              is_listed: boolean;
              title: string;
              poll: Encoded.ContractAddress;
            }>
              }>({
                ...sdk.getContext(),
                aci: REGISTRY_WITH_EVENTS_ACI,
                address: CONFIG.GOVERNANCE_CONTRACT_ADDRESS,
              }).then((contract) => contract.polls()),
          sdk.getHeight(),
        ]);
        return { polls, height };
      },
      staleTime: 5 * 60 * 1000, // 5 minutes
    });
    // A query per list, so when one fails the other stays on screen.
    const orderings = useQueries({
      queries: (params.status === 'all' ? [false, true] : [params.status === 'closed']).map((closed) => ({
        queryKey: ['governance', 'polls', { closed }],
        queryFn: () => GovernanceApi.getPollOrdering(closed),
        staleTime: 5 * 60 * 1000, // 5 minutes
      })),
    });
    const queries = [registry, ...orderings];

    const loaded = orderings.flatMap((ordering) => ordering.data?.data ?? []);
    // An empty list only counts once the other one had its chance to add to it.
    const isPending = registry.isPending
      || (loaded.length === 0 && orderings.some((ordering) => ordering.isPending));

    let data;
    if (!isPending && registry.data && orderings.some((ordering) => ordering.data)) {
      const height = currentBlockHeight ?? registry.data.height;
      const search = params.search?.trim().toLowerCase() ?? '';
      // The registry can list one poll contract under several ids; show it once.
      const seen = new Set<string>();
      data = loaded
        .filter(({ poll }) => !seen.has(poll) && seen.add(poll))
        .map(({ id, ...others }) => ({
          id,
          ...others,
          title: registry.data.polls.get(BigInt(id))?.title ?? '',
          endDate: others.closeHeight == null
            ? undefined
            : new Date(Date.now() + (others.closeHeight - height) * 3 * 60 * 1000),
          status: (others.closeHeight == null || others.closeHeight > height
            ? 'open' : 'closed') as 'open' | 'closed',
        }))
        .filter(({ title }) => title.toLowerCase().includes(search));
    }

    return {
      data,
      isPending,
      error: queries.find((query) => query.error)?.error ?? null,
      refetch: () => Promise.all(
        queries.filter((query) => query.error).map((query) => query.refetch()),
      ),
    };
  };

  // Single poll query
  const usePoll = (id?: Encoded.ContractAddress) => useQuery(pollOverview(id));

  // Poll results query
  const usePollResults = (id?: Encoded.ContractAddress) => useQuery({
    ...pollOverview(id), select: pollResults,
  });

  // The account's own vote, or null. From the poll contract: the governance server only learns of
  // a mined vote some time later.
  const useMyVote = (id?: Encoded.ContractAddress) => useQuery({
    queryKey: ['governance', 'myVote', id, activeAccount],
    enabled: !!id && !!activeAccount,
    queryFn: async () => {
      const poll = await Contract.initialize<{
          voted_option:(voter: Encoded.AccountAddress) => bigint | undefined
            }>({
              ...sdk.getContext(),
              aci: GOVERNANCE_POLL_ACI as any,
              address: id,
            });
      const { decodedResult } = await poll.voted_option(activeAccount);
      return decodedResult == null ? null : Number(decodedResult);
    },
    staleTime: 1 * 60 * 1000, // 1 minute
  });

  // Delegation query
  const useDelegation = () => useQuery<Encoded.AccountAddress | null>({
    queryKey: ['governance', 'delegation', activeAccount],
    enabled: !!activeAccount,
    queryFn: async () => {
      const registry = await Contract.initialize<{
          delegatee:(account: Encoded.AccountAddress) => Encoded.AccountAddress | undefined
            }>({
              ...sdk.getContext(),
              aci: REGISTRY_WITH_EVENTS_ACI as any,
              address: CONFIG.GOVERNANCE_CONTRACT_ADDRESS,
            });
      return (await registry.delegatee(activeAccount)).decodedResult ?? null;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  // Delegators query
  const useDelegators = () => useQuery({
    queryKey: ['governance', 'delegators', activeAccount],
    enabled: !!activeAccount,
    queryFn: async () => (
      (await GovernanceApi.getDelegatedPower(activeAccount)).flattenedDelegationTree
    ),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });

  // SDK calls wait for a mined transaction and reject failed contract execution.
  // Indexer notifications are best effort and must not turn a confirmed vote into a failure.
  const notifyIndexer = (topic: string, pollAddress?: Encoded.ContractAddress) => {
    GovernanceApi.submitContractEvent(topic, pollAddress).then(() => {
      queryClient.invalidateQueries({
        queryKey: pollAddress
          ? ['governance', 'poll', pollAddress]
          : ['governance', 'delegation'],
      });
    }).catch(() => {
      /* Normal query refresh recovers if the indexer is temporarily unavailable. */
    });
  };

  // A read started before the transaction was mined would bring the old value back if it finished
  // after this.
  const setMinedData = async (queryKey: QueryKey, value: unknown) => {
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, value);
  };

  // Submit vote mutation
  const useSubmitVote = () => useMutation({
    mutationFn: async ({ pollAddress, option }: VoteParams) => {
      if (!activeAccount) throw new Error('No wallet connected');
      const signer = pinSigner(sdk, activeAccount);

      const poll = await Contract.initialize<{
          vote:(opt: number) => void
            }>({
              ...signer.getContext(),
              aci: GOVERNANCE_POLL_ACI as any,
              address: pollAddress,
            });
      await poll.vote(option, { waitMined: true, confirm: false });
      track('governance_vote_done');
      return signer.address;
    },
    onSuccess: async (account, { pollAddress, option }) => {
      await setMinedData(['governance', 'myVote', pollAddress, account], option);
      notifyIndexer('Vote', pollAddress);
    },
  });

  // Revoke vote mutation
  const useRevokeVote = () => useMutation({
    mutationFn: async (pollAddress: Encoded.ContractAddress) => {
      if (!activeAccount) throw new Error('No wallet connected');
      const signer = pinSigner(sdk, activeAccount);

      const poll = await Contract.initialize<{
          revoke_vote:() => void
            }>({
              ...signer.getContext(),
              aci: GOVERNANCE_POLL_ACI as any,
              address: pollAddress,
            });
      await poll.revoke_vote({ waitMined: true, confirm: false });
      return signer.address;
    },
    onSuccess: async (account, pollAddress) => {
      await setMinedData(['governance', 'myVote', pollAddress, account], null);
      notifyIndexer('RevokeVote', pollAddress);
    },
  });

  // Set delegation mutation
  const useSetDelegation = () => useMutation({
    mutationFn: async (delegateTo: Encoded.AccountAddress) => {
      if (!activeAccount) throw new Error('No wallet connected');
      const signer = pinSigner(sdk, activeAccount);

      const registry = await Contract.initialize<{
          delegate:(to: Encoded.AccountAddress) => void
            }>({
              ...signer.getContext(),
              aci: REGISTRY_WITH_EVENTS_ACI as any,
              address: CONFIG.GOVERNANCE_CONTRACT_ADDRESS,
            });

      await registry.delegate(delegateTo, { waitMined: true, confirm: false });
      return signer.address;
    },
    onSuccess: async (account, delegateTo) => {
      await setMinedData(['governance', 'delegation', account], delegateTo);
      notifyIndexer('Delegation');
    },
  });

  // Revoke delegation mutation
  const useRevokeDelegation = () => useMutation({
    mutationFn: async () => {
      if (!activeAccount) throw new Error('No wallet connected');
      const signer = pinSigner(sdk, activeAccount);

      const registry = await Contract.initialize<{
          revoke_delegation:() => void
            }>({
              ...signer.getContext(),
              aci: REGISTRY_WITH_EVENTS_ACI as any,
              address: CONFIG.GOVERNANCE_CONTRACT_ADDRESS,
            });

      await registry.revoke_delegation({ waitMined: true, confirm: false });
      return signer.address;
    },
    onSuccess: async (account) => {
      await setMinedData(['governance', 'delegation', account], null);
      notifyIndexer('RevokeDelegation');
    },
  });

  return {
    // Queries
    usePolls,
    usePoll,
    usePollResults,
    useMyVote,
    useDelegation,
    useDelegators,

    // Mutations
    useSubmitVote,
    useRevokeVote,
    useSetDelegation,
    useRevokeDelegation,
  };
};
