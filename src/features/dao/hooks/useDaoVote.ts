import {
  useState, useEffect, useCallback, useMemo, useRef,
} from 'react';
import type { AeSdkBase, Encoded } from '@aeternity/aepp-sdk';
import { useQueryClient } from '@tanstack/react-query';
import { initDAOVote, initFallBack, VoteState } from 'bctsl-sdk';
import { useAeSdk, useAccount } from '@/hooks';
import { pinSigner } from '@/utils/pinSigner';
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
  const [voteState, setVoteState] = useState<VoteState>();
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [actionError, setActionError] = useState<unknown>();
  // The newest read of the vote failed, so what is shown can be out of date.
  const [readFailed, setReadFailed] = useState(false);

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
  const voteTimeout = earlierVote
    ? earlierVotes?.voteTimeout
    : dao.state && Number(dao.state.vote_timeout);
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

  // Loading, block refreshes and action refreshes can overlap; the newest one started wins.
  const latestRead = useRef(0);
  const refreshVoteState = useCallback(async () => {
    if (!sdk) return;
    latestRead.current += 1;
    const read = latestRead.current;
    try {
      const state = await (await initDAOVote(sdk, voteAddress, voteId)).state();
      if (read !== latestRead.current) return;
      setVoteState(state);
      setReadFailed(false);
    } catch {
      if (read === latestRead.current) setReadFailed(true);
    }
  }, [sdk, voteAddress, voteId]);

  // Neither read throws, so one that fails does not keep the other from updating the page.
  const { init: initDao } = dao;
  const refresh = useCallback(async () => {
    queryClient.invalidateQueries({ queryKey: ['dao-votes'] });
    await Promise.all([refreshVoteState(), initDao()]);
  }, [refreshVoteState, initDao, queryClient]);
  // An action can end after the account changed: the one on screen by then is refreshed.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // Runs an action as the account that clicked, whatever the wallet switches to meanwhile. A
  // failed or cancelled signature is kept in `actionError` for the page to show.
  const applyAction = useCallback(async (action: (signer: AeSdkBase) => Promise<unknown>) => {
    if (!sdk || !activeAccount) return;
    setActionLoading(true);
    setActionError(undefined);
    try {
      await action(pinSigner(sdk, activeAccount));
    } catch (error) {
      setActionError(error);
    }
    await refreshRef.current();
    setActionLoading(false);
  }, [sdk, activeAccount]);

  const revokeVote = useCallback(() => applyAction(async (signer) => {
    await (await initDAOVote(signer, voteAddress, voteId)).revokeVote();
  }), [voteAddress, voteId, applyAction]);

  const withdraw = useCallback(() => applyAction(async (signer) => {
    await (await initDAOVote(signer, voteAddress, voteId)).withdraw();
  }), [voteAddress, voteId, applyAction]);

  // The vote address comes from the link. Voting grants that contract an allowance and applying
  // runs the DAO's vote `voteId`, so both need it to be that vote, and one of the sale's token.
  // Read fresh: the sale can have moved to another DAO since this page loaded, and the loaded state
  // can predate a vote created moments ago. Revoke and withdraw grant nothing, and stay open so
  // tokens can come back from the votes of a DAO that was replaced.
  const findInSale = useCallback(async (signer: AeSdkBase) => {
    const sale = await initFallBack(signer, tokenSaleAddress);
    const [currentDao, token] = await Promise.all([
      sale.checkAndGetDAO(),
      sale.tokenContractInstance(),
    ]);
    const inDao = (await currentDao.state()).votes.get(voteId)?.[1] === voteAddress;
    if (!inDao || voteState?.token !== token.$options.address) throw new Error(VOTE_NOT_LISTED);
    return { currentDao, token };
  }, [voteState?.token, tokenSaleAddress, voteId, voteAddress]);

  const applyVote = useCallback(() => applyAction(async (signer) => {
    const { currentDao } = await findInSale(signer);
    await currentDao.applyVoteSubject(voteId);
  }), [voteId, applyAction, findInSale]);

  // Votes with the account's whole token balance, which the vote contract then holds.
  const voteOption = useCallback((option: boolean) => applyAction(async (signer) => {
    const { token } = await findInSale(signer);
    const { decodedResult: stake } = await token.balance(signer.address);
    // Nothing to vote with any more; the refresh that follows makes the page say so.
    if (!stake) return;
    await (await initDAOVote(signer, voteAddress, voteId)).vote(option, stake, token);
  }), [voteAddress, voteId, applyAction, findInSale]);

  useEffect(() => {
    refreshVoteState();
  }, [refreshVoteState]);

  // Others vote while this page is open, and the result can still turn after the vote closed:
  // turnout is measured against the token supply of the moment it is applied.
  const { updateState: refreshDao } = dao;
  const settled = applied || (!!voteState && currentBlockHeight != null
    && currentBlockHeight > Number(voteState.close_height) + (voteTimeout ?? 0));
  const lastHeight = useRef(currentBlockHeight);
  useEffect(() => {
    const isNewBlock = lastHeight.current != null && lastHeight.current !== currentBlockHeight;
    lastHeight.current = currentBlockHeight;
    if (!isNewBlock || (settled && !readFailed)) return;
    refreshVoteState();
    refreshDao();
  }, [currentBlockHeight, settled, readFailed, refreshVoteState, refreshDao]);

  return {
    voteState,
    actionLoading,
    actionError,
    readFailed,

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
    refresh,
  };
}
