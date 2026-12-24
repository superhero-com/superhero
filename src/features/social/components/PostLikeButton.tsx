import { useAtomValue } from 'jotai';
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query';
import { Heart, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { CONFIG } from '@/config';
import {
  readPostLike, timelinePostKey, validTimelineId, type PostLike,
} from '@/api/timelineLikes';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useModal } from '@/hooks/useModal';
import { usePendingTransactionsVersion } from '@/features/pending-transactions/usePendingTransactions';
import { TxPayloadType, useTransactionNotification } from '@/features/transaction-notification';
import { pendingLike, sendPostLike } from '../utils/timelineLikes';

const LikeAction = ({ id: postId, count, liked }: PostLike) => {
  const { t } = useTranslation('social');
  const { sdk, activeAccount } = useAeSdk();
  const { openModal } = useModal();
  const { notifySubmitted, notifyError } = useTransactionNotification();
  usePendingTransactionsVersion();
  const pending = activeAccount && pendingLike(postId, activeAccount);
  const mutationKey = timelinePostKey(postId, activeAccount);
  const sending = useIsMutating({ mutationKey }) > 0;
  const busy = sending || Boolean(pending && pending.step === 'sent');
  const selected = pending && pending.step === 'confirmed' ? pending.meta.action === 'like' : liked;
  const total = Math.max(0, count + Number(selected) - Number(liked));
  const mutation = useMutation({
    mutationKey,
    retry: false,
    mutationFn: async () => {
      if (!activeAccount || !sdk) throw new Error('Connect a wallet');
      const payload = {
        type: TxPayloadType.TimelineLike, id: postId, account: activeAccount, like: !selected,
      } as const;
      notifySubmitted(payload);
      try {
        await sendPostLike(sdk, activeAccount, postId, !selected);
      } catch (error) {
        notifyError(t('postLayout.likeFailed'), payload);
        throw error;
      }
    },
  });

  const label = t(selected ? 'postLayout.unlike' : 'postLayout.like');
  return (
    <button
      type="button"
      className="feed-post__like"
      aria-pressed={selected}
      aria-label={`${label} (${total})`}
      title={label}
      disabled={busy}
      aria-busy={busy}
      onClick={(event) => {
        event.stopPropagation();
        if (!activeAccount) openModal({ name: 'connect-wallet' });
        else if (!busy) mutation.mutate();
      }}
    >
      {busy ? <LoaderCircle className="animate-spin" /> : <Heart fill={selected ? 'currentColor' : 'none'} />}
      <span>{total}</span>
    </button>
  );
};

const PostLikeButton = ({ postId }: { postId: string }) => {
  const wallet = useAtomValue(activeAccountAtom);
  const enabled = Boolean(CONFIG.TIMELINE_LIKES_CONTRACT) && validTimelineId(postId);
  const { data } = useQuery({
    queryKey: timelinePostKey(postId, wallet),
    queryFn: () => readPostLike(postId, wallet),
    enabled,
    retry: false,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  if (!enabled || !data) return null;
  return <LikeAction id={postId} count={data.count} liked={data.liked} />;
};

export default PostLikeButton;
