import {
  useState, useEffect, useCallback, useMemo,
} from 'react';
import { Encoded } from '@aeternity/aepp-sdk';
import { useQueryClient } from '@tanstack/react-query';
import { initDAOVote, Vote, VoteState } from 'bctsl-sdk';
import { useAeSdk, useAccount } from '@/hooks';
import { useDao } from './useDao';
import { useEarlierDaoVotes } from './useDaoVotes';
import { VOTE_NOT_LISTED } from '../utils/daoErrors';
import {
  DaoVoteStatus, voterActions, voterPosition, voteStatus, voteTally,
} from '../utils/voteRules';

export interface UseDaoVoteProps {
  tokenSaleAddress: Encoded.ContractAddress;
  voteAddress: Encoded.ContractAddress;
  voteId: bigint;
  /** The DAO the token was created with, to recognise its votes after it was replaced. */
  originalDao?: string;
}

export function useDaoVote({
  tokenSaleAddress, voteAddress, voteId, originalDao,
}: UseDaoVoteProps) {
  const [vote, setVote] = useState<Vote>();
  const [voteState, setVoteState] = useState<VoteState>();
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [actionError, setActionError] = useState<unknown>();
  const [loadError, setLoadError] = useState(false);

  const { sdk, currentBlockHeight } = useAeSdk();
  const { activeAccount } = useAccount();
  const queryClient = useQueryClient();

  const dao = useDao({
    tokenSaleAddress,
  });

  // The link may pair the id with another contract; only that vote's own entry counts.
  const entry = dao.state?.votes?.get(voteId);
  const listed = entry?.[1] === voteAddress;
  const { data: earlierVotes } = useEarlierDaoVotes(tokenSaleAddress, originalDao);
  const earlierVote = listed
    ? undefined
    : earlierVotes?.votes.find(({ id, address }) => id === voteId && address === voteAddress);
  const fromEarlierDao = !!earlierVote;
  const applied = earlierVote?.applied ?? (listed && entry[0]);
  const voteTimeout = earlierVote ? earlierVotes?.voteTimeout : dao.state && Number(dao.state.vote_timeout);
  const tokenSupply = dao.tokenSupply ?? earlierVotes?.tokenSupply;

  // Status, tally and the account's options, computed with the contract's own pass rules
  // (see utils/voteRules).
  const tally = useMemo(
    () => (voteState ? voteTally(voteState, tokenSupply) : undefined),
    [voteState, tokenSupply],
  );

  const status = useMemo((): DaoVoteStatus | undefined => {
    if (!voteState || voteTimeout == null || currentBlockHeight == null) return undefined;
    return voteStatus({
      voteState, applied, height: currentBlockHeight, voteTimeout, tokenSupply,
    });
  }, [voteState, applied, voteTimeout, tokenSupply, currentBlockHeight]);

  const position = useMemo(
    () => voterPosition(voteState, activeAccount),
    [voteState, activeAccount],
  );

  const actions = useMemo(
    () => (voteState && currentBlockHeight != null ? voterActions({
      closeHeight: Number(voteState.close_height),
      height: currentBlockHeight,
      status: fromEarlierDao ? undefined : status,
      position,
      hasAccount: !!activeAccount,
    }) : undefined),
    [voteState, currentBlockHeight, fromEarlierDao, status, position, activeAccount],
  );

  const refreshVoteState = useCallback(async () => {
    if (!vote) return;
    setVoteState(await vote.state());
  }, [vote]);

  const init = useCallback(async () => {
    if (!sdk) return;

    const newVote = await initDAOVote(sdk, voteAddress, voteId);
    setVote(newVote);
    setVoteState(await newVote.state());
  }, [sdk, voteAddress, voteId]);

  // A failed or cancelled signature is kept in `actionError` for the page to show.
  const applyAction = useCallback(async (action: () => unknown | Promise<unknown>) => {
    setActionLoading(true);
    setActionError(undefined);
    try {
      await action();
    } catch (error) {
      setActionError(error);
    } finally {
      try {
        await refreshVoteState();
        await dao.init();
        queryClient.invalidateQueries({ queryKey: ['dao-votes'] });
      } finally {
        setActionLoading(false);
      }
    }
  }, [refreshVoteState, dao, queryClient]);

  const revokeVote = useCallback(async () => {
    if (!vote) return;
    await applyAction(() => vote.revokeVote());
  }, [vote, applyAction]);

  const withdraw = useCallback(async () => {
    if (!vote) return;
    await applyAction(() => vote.withdraw());
  }, [vote, applyAction]);

  // The vote address comes from the link. Voting grants that contract an allowance and applying
  // runs the DAO's vote `voteId`, so both need it to be that vote. Read fresh: the state this page
  // loaded can predate a vote created moments ago. Revoke and withdraw grant nothing, and stay
  // open so tokens can come back from the votes of a DAO that was replaced.
  const ensureListed = useCallback(async () => {
    const address = (await dao.dao?.state())?.votes.get(voteId)?.[1];
    if (address !== voteAddress) throw new Error(VOTE_NOT_LISTED);
  }, [dao.dao, voteId, voteAddress]);

  const applyVote = useCallback(async () => {
    await applyAction(async () => {
      await ensureListed();
      await dao.applyVoteSubject(voteId);
    });
  }, [dao, voteId, applyAction, ensureListed]);

  // Votes with the account's whole token balance, which the vote contract then holds.
  const voteOption = useCallback(async (option: boolean) => {
    if (!vote || !dao.userTokenBalance || !dao.tokenInstanceRef) {
      return;
    }

    await applyAction(async () => {
      await ensureListed();
      await vote.vote(option, dao.userTokenBalance!, dao.tokenInstanceRef!);
    });
  }, [vote, dao.userTokenBalance, dao.tokenInstanceRef, applyAction, ensureListed]);

  // Initialize when tokenSaleAddress changes
  useEffect(() => {
    setLoadError(false);
    // A wrong or missing vote address would otherwise leave the page loading forever.
    init().catch(() => setLoadError(true));
  }, [tokenSaleAddress, init]);

  return {
    vote,
    voteState,
    actionLoading,
    actionError,
    loadError,

    status,
    tally,
    position,
    actions,
    voteTimeout,
    fromEarlierDao,
    tokenSymbol: dao.tokenMetaInfo?.symbol,
    tokenDecimals: dao.tokenMetaInfo ? Number(dao.tokenMetaInfo.decimals) : 18,
    userTokenBalance: dao.userTokenBalance,
    daoLoaded: dao.loaded,
    // The DAO's setup finished without its state, so the status and the ballot can't be shown.
    daoFailed: dao.loaded && !dao.state,

    // methods
    voteOption,
    revokeVote,
    withdraw,
    applyVote,
    refreshVoteState,
  };
}
