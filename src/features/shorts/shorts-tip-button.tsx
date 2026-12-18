import { useAtomValue } from 'jotai';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { IconDiamond } from '@/icons';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { useModal } from '@/hooks/useModal';
import { usePendingTransactionsVersion } from '@/features/pending-transactions/usePendingTransactions';
import {
  pendingShortTips, shortTipKey, shortTipSummary, type ShortTipTarget,
} from './shorts-tips';
import { shortsAe, shortsUnit } from './shorts-pricing';

export const ShortsTipButton = ({
  target, creator, active, busy, onConnect,
}: {
  target: ShortTipTarget; creator: string; active: boolean; busy: boolean;
  onConnect?: () => unknown;
}) => {
  const account = useAtomValue(activeAccountAtom);
  const { openModal } = useModal();
  usePendingTransactionsVersion();
  const pending = pendingShortTips(target);
  const { data, isError, refetch } = useQuery({
    queryKey: shortTipKey(target),
    queryFn: ({ signal }) => shortTipSummary(target, signal),
    enabled: active,
    staleTime: 5000,
    refetchInterval: active ? 10000 : false,
    retry: 1,
  });
  const sending = pending.some((tx) => tx.account === account && tx.step === 'sent');
  let total: string | undefined;
  if (data?.creator === creator) {
    const [whole, fraction = ''] = data.totalTips.split('.');
    const indexed = BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'));
    total = shortsAe(pending.filter((tx) => tx.step === 'confirmed' && tx.meta.recipient === creator && !data.indexedHashes.includes(tx.txHash))
      .reduce((sum, tx) => sum + BigInt(tx.meta.amount || '0'), indexed));
  }
  const amountLabel = total === undefined ? '—' : `${new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 3 }).format(Number(total))} AE`;
  const own = account === creator;
  const label = own ? 'Your Short tips' : 'Tip Short';
  return (
    <div className="sv-action">
      <button
        type="button"
        className="sv-action-button"
        aria-label={label}
        title={own ? 'You cannot tip your own Short' : 'Tip the creator'}
        disabled={busy || sending || own}
        onClick={() => {
          openModal({ name: 'tip', props: { toAddress: creator, short: target, onConnect } });
        }}
      >
        {sending ? <Loader2 size={23} className="animate-spin" aria-hidden="true" /> : <IconDiamond className="w-[23px] h-[23px]" aria-hidden="true" />}
      </button>
      <strong className="sv-comment-count" title={total === undefined ? 'Tip total unavailable' : `${total} ${shortsUnit(target.network)} in tips`}>
        {sending ? 'Sending' : <bdi dir="ltr">{amountLabel}</bdi>}
      </strong>
      {isError && <button type="button" className="sv-tip-retry" onClick={() => { refetch(); }} aria-label="Retry tip total">Retry</button>}
    </div>
  );
};
