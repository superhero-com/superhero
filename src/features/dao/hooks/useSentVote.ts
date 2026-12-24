import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import type { DAO, VoteMetadata } from 'bctsl-sdk';
import { CONFIG } from '@/config';
import { useAeSdk } from '@/hooks';
import { sendVote } from '../utils/createVote';
import {
  checkSentVote, CreatedVote, forgetSentVote, getSentVote, isSentFrom, SentVote,
} from '../utils/sentVote';

const CHECK_INTERVAL_MS = 3_000;

/**
 * Sends the active account's new vote for a sale and follows it until the chain settles it, also
 * after a reload: while `sent` is true, sending another could pay the fee twice.
 */
export function useSentVote(
  saleAddress: string | undefined,
  onCreated: (vote?: CreatedVote) => void,
) {
  const { activeAccount, activeNetwork, staticAeSdk } = useAeSdk();
  const networkId = activeNetwork?.networkId ?? CONFIG.NETWORK;
  const node = staticAeSdk?.api;
  const scope = useMemo(
    () => (
      saleAddress && activeAccount
        ? { networkId, account: activeAccount, saleAddress }
        : undefined
    ),
    [networkId, activeAccount, saleAddress],
  );
  const [saved, setSaved] = useState<SentVote>();
  const [failure, setFailure] = useState<Error>();
  const onCreatedRef = useRef(onCreated);
  onCreatedRef.current = onCreated;
  // The account can change while its wallet prompt is open: only the one on screen is read again.
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const readSaved = useCallback(() => {
    setSaved(scopeRef.current && getSentVote(scopeRef.current));
  }, []);

  useEffect(() => {
    readSaved();
    setFailure(undefined);
  }, [scope, readSaved]);

  const sent = saved && scope && isSentFrom(saved, scope) ? saved : undefined;
  useEffect(() => {
    if (!sent || !node) return undefined;
    let following = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const outcome = await checkSentVote(sent, node);
      if (!following) return;
      if (outcome.state === 'pending') {
        timer = setTimeout(check, CHECK_INTERVAL_MS);
        return;
      }
      forgetSentVote(sent);
      setSaved(undefined);
      if (outcome.state === 'failed') setFailure(outcome.error);
      else onCreatedRef.current(outcome.vote);
    };
    check();
    return () => {
      following = false;
      clearTimeout(timer);
    };
  }, [sent, node]);

  const send = useCallback(async (dao: DAO, metadata: VoteMetadata) => {
    if (!scope) return;
    setFailure(undefined);
    try {
      await sendVote(dao, scope, metadata);
    } finally {
      // Also when it failed: another tab's vote can be the reason.
      readSaved();
    }
  }, [scope, readSaved]);

  return { sent: !!sent, failure, send };
}
