import {
  QueryKey, useIsMutating, useMutation, useQueries, useQuery, useQueryClient,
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

  // The registry makes the list, as the governance server can take a minute to answer. Anyone can
  // register a contract, though, and only the server checks its code, so a poll the server leaves
  // out is hidden once it answers. Its ranking is unused: polls would move when it arrived.
  const usePolls = (params: { status: 'all' | 'open' | 'closed'; search?: string }) => {
    const registry = useQuery({
      queryKey: ['governance', 'registry'],
      queryFn: async () => {
        const [{ decodedResult: polls }, height] = await Promise.all([
          Contract.initialize<{
            polls:() => Map<bigint, {
              close_height: bigint | undefined;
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
    // A query per list, so a slow or failed one does not hold back the other's counts.
    const [openCounts, closedCounts] = useQueries({
      queries: [false, true].map((closed) => ({
        queryKey: ['governance', 'polls', { closed }],
        queryFn: () => GovernanceApi.getPollOrdering(closed),
        staleTime: 5 * 60 * 1000, // 5 minutes
      })),
    });
    const countsByStatus = { open: openCounts, closed: closedCounts };
    const queriesOnScreen = [
      registry,
      ...(params.status === 'all' ? [openCounts, closedCounts] : [countsByStatus[params.status]]),
    ];

    let data;
    if (registry.data) {
      const height = currentBlockHeight ?? registry.data.height;
      const search = params.search?.trim().toLowerCase() ?? '';
      // Both lists, as a poll that has just closed is still in the open one.
      const voteCountByPoll = new Map([openCounts, closedCounts]
        .flatMap(({ data: counts }) => counts?.data ?? [])
        .map(({ poll, voteCount }) => [poll, voteCount]));
      // The registry can list one poll contract under several ids; show it once.
      const seen = new Set<string>();
      data = [...registry.data.polls]
        .filter(([, entry]) => entry.is_listed && !seen.has(entry.poll) && seen.add(entry.poll))
        .map(([id, { poll, title, close_height: closeHeight }]) => ({
          id: Number(id),
          poll,
          title,
          voteCount: voteCountByPoll.get(poll),
          endDate: closeHeight == null
            ? undefined
            : new Date(Date.now() + (Number(closeHeight) - height) * 3 * 60 * 1000),
          status: (closeHeight == null || closeHeight > height
            ? 'open' : 'closed') as 'open' | 'closed',
        }))
        .filter(({ poll, title, status }) => title.toLowerCase().includes(search)
          && (params.status === 'all' || status === params.status)
          && (voteCountByPoll.has(poll) || !countsByStatus[status].data))
        // Open polls first, then the newest.
        .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.id - a.id);
    }

    return {
      data,
      isPending: registry.isPending,
      error: queriesOnScreen.find((query) => query.error)?.error ?? null,
      refetch: () => Promise.all(
        queriesOnScreen.filter((query) => query.error).map((query) => query.refetch()),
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

  // By account, not by component: the page is remounted when the account changes, and must still
  // know of a delegation sent before.
  const delegationKey = ['governance', 'delegation', activeAccount];
  const useIsDelegating = (action: 'set' | 'revoke') => (
    useIsMutating({ mutationKey: [...delegationKey, action] }) > 0
  );

  // Set delegation mutation
  const useSetDelegation = () => useMutation({
    mutationKey: [...delegationKey, 'set'],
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
    mutationKey: [...delegationKey, 'revoke'],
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
    useIsDelegating,

    // Mutations
    useSubmitVote,
    useRevokeVote,
    useSetDelegation,
    useRevokeDelegation,
  };
};
