import { useAtomValue } from 'jotai';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconDiamond } from '@/icons';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { useModal } from '@/hooks/useModal';
import { usePendingTransactionsVersion } from '@/features/pending-transactions/usePendingTransactions';
import {
  pendingShortTips, shortTipKey, shortTipSummary, type ShortTipTarget,
} from './shorts-tips';
import { shortsAe, shortsUnit } from './shorts-pricing';
import { formatCompact } from './shorts-format';

export const ShortsTipButton = ({
  target, creator, active, busy, onConnect,
}: {
  target: ShortTipTarget; creator: string; active: boolean; busy: boolean;
  onConnect?: () => unknown;
}) => {
  const { t } = useTranslation('shorts');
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
  const amountLabel = total === undefined ? '—' : `${formatCompact(Number(total), 3)} AE`;
  const own = account === creator;
  const label = t(own ? 'tip.own' : 'tip.tip');
  return (
    <div className="sv-action">
      <button
        type="button"
        className="sv-action-button"
        aria-label={label}
        title={t(own ? 'tip.ownTitle' : 'tip.tipTitle')}
        disabled={busy || sending || own}
        onClick={() => {
          openModal({ name: 'tip', props: { toAddress: creator, short: target, onConnect } });
        }}
      >
        {sending ? <Loader2 size={23} className="animate-spin" aria-hidden="true" /> : <IconDiamond className="w-[23px] h-[23px]" aria-hidden="true" />}
      </button>
      <strong className="sv-comment-count" title={total === undefined ? t('tip.totalUnavailable') : t('tip.total', { amount: total, unit: shortsUnit(target.network) })}>
        {sending ? t('tip.sending') : <bdi dir="ltr">{amountLabel}</bdi>}
      </strong>
      {isError && <button type="button" className="sv-tip-retry" onClick={() => { refetch(); }} aria-label={t('tip.retry')}>{t('common.retry')}</button>}
    </div>
  );
};
