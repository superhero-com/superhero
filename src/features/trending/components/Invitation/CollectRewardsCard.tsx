import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Encoded } from '@aeternity/aepp-sdk';
import { useTranslation } from 'react-i18next';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertCircle, Check, RefreshCw, Wallet,
} from 'lucide-react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { getAffiliationTreasury } from '@/libs/affiliation';
import { Decimal } from '@/libs/decimal';
import { pinSigner } from '@/utils/pinSigner';
import LivePriceFormatter from '@/features/shared/components/LivePriceFormatter';
import Spinner from '@/components/Spinner';
import { MIN_INVITEES, MIN_SPENT_AE } from './inviteRules';

type UniqueInviteesState =
  | 'ThresholdReached'
  | { ThresholdReached: [] }
  | { WaitingForInvitations: [unknown, unknown] };

type InviteeProgress = { address: string; spentAe: Decimal; progressPct: number; reached: boolean };
type Progress = {
  thresholdReached: boolean;
  reachedCount: number;
  inProgressCount: number;
  invitees: InviteeProgress[];
};

const NO_PROGRESS: Progress = {
  thresholdReached: false, reachedCount: 0, inProgressCount: 0, invitees: [],
};

function isThresholdReachedState(state: unknown): boolean {
  if (!state) return false;
  if (state === 'ThresholdReached') return true;
  return typeof state === 'object' && 'ThresholdReached' in (state as any);
}

function getWaitingForInvitations(state: unknown): [unknown, unknown] | null {
  if (!state || typeof state !== 'object') return null;
  const waiting = (state as any).WaitingForInvitations;
  return Array.isArray(waiting) && waiting.length === 2 ? (waiting as [unknown, unknown]) : null;
}

function normalizeAddressSetToArray(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((x) => typeof x === 'string') as string[];
  if (value instanceof Set) return Array.from(value).filter((x): x is string => typeof x === 'string');
  if (typeof (value as any).values === 'function') {
    try {
      return Array.from((value as any).values()).filter((x): x is string => typeof x === 'string');
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeAddressToAettosEntries(value: unknown): Array<[string, string]> {
  if (!value) return [];
  if (value instanceof Map) {
    return Array.from(value.entries())
      .filter(([k]) => typeof k === 'string')
      .map(([k, v]) => [k as string, String(v)]);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => (Array.isArray(item) && item.length >= 2 ? [item[0], item[1]] : null))
      .filter((x): x is [unknown, unknown] => !!x)
      .filter(([k]) => typeof k === 'string')
      .map(([k, v]) => [k as string, String(v)]);
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, String(v)]);
  }
  return [];
}

function toProgress(state: UniqueInviteesState): Progress {
  if (isThresholdReachedState(state)) {
    return {
      thresholdReached: true, reachedCount: MIN_INVITEES, inProgressCount: 0, invitees: [],
    };
  }

  const waiting = getWaitingForInvitations(state);
  if (!waiting) return NO_PROGRESS;

  const reachedAddresses = normalizeAddressSetToArray(waiting[0]);
  const waitingEntries = normalizeAddressToAettosEntries(waiting[1]);

  const progressItems: InviteeProgress[] = [];

  reachedAddresses.forEach((addr) => {
    progressItems.push({
      address: addr,
      spentAe: Decimal.from(MIN_SPENT_AE),
      progressPct: 100,
      reached: true,
    });
  });

  waitingEntries.forEach(([addr, aettosStr]) => {
    const spent = Decimal.fromBigNumberString(aettosStr);
    const pct = Math.max(
      0,
      Math.min(99, Number(spent.div(MIN_SPENT_AE).mul(100).toString(0))),
    );
    progressItems.push({
      address: addr,
      spentAe: spent,
      progressPct: Number.isFinite(pct) ? pct : 0,
      reached: false,
    });
  });

  progressItems.sort((a, b) => {
    if (a.reached !== b.reached) return a.reached ? -1 : 1;
    if (a.spentAe.eq(b.spentAe)) return 0;
    return a.spentAe.gt(b.spentAe) ? -1 : 1;
  });

  return {
    thresholdReached: false,
    reachedCount: reachedAddresses.length,
    inProgressCount: waitingEntries.length,
    invitees: progressItems,
  };
}

function isKeyNotFound(error: any): boolean {
  const msg = error?.message
    ?? error?.reason
    ?? (error?.cause && typeof error.cause === 'object' && (error.cause as any)?.message)
    ?? String(error);
  return typeof msg === 'string' && (msg.includes('Key does not exist') || msg.includes('Maps:'));
}

// Keyed by account, so a read about the previous account never lands on the selected one's.
const rewardsKey = (account?: string) => ['affiliation', 'rewards', account];
const uniqueInviteesKey = (account?: string) => ['affiliation', 'uniqueInvitees', account];
// Read when the card opens or the account changes, not on every window focus.
const READ_OPTIONS = { staleTime: 0, refetchOnWindowFocus: false } as const;

const CollectRewardsCard = () => {
  const { t } = useTranslation('trending');
  const { sdk, activeAccount, isActiveAccount } = useAeSdk();
  const queryClient = useQueryClient();

  const [collectingReward, setCollectingReward] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const rewardsQuery = useQuery({
    queryKey: rewardsKey(activeAccount),
    enabled: !!activeAccount && !!sdk,
    ...READ_OPTIONS,
    queryFn: async () => {
      try {
        const affiliationTreasury = await getAffiliationTreasury(sdk as any);
        const rewards = await affiliationTreasury.getAccumulatedRewards(
          activeAccount as Encoded.AccountAddress,
        );
        return Decimal.fromBigNumberString(rewards.toString());
      } catch (error) {
        console.error('Failed to calculate accumulated rewards:', error);
        throw error;
      }
    },
  });

  const progressQuery = useQuery({
    queryKey: uniqueInviteesKey(activeAccount),
    enabled: !!activeAccount && !!sdk,
    ...READ_OPTIONS,
    queryFn: async () => {
      try {
        const affiliationTreasury = await getAffiliationTreasury(sdk as any);
        return toProgress(await affiliationTreasury.getUniqueInvitee(
          activeAccount as Encoded.AccountAddress,
        ));
      } catch (error) {
        // The contract keeps no entry until an invitee buys.
        if (isKeyNotFound(error)) return NO_PROGRESS;
        console.error('Failed to calculate unique invitees:', error);
        throw error;
      }
    },
  });

  // A failed re-read after a withdraw must not leave the paid-out rewards on offer.
  const accumulatedRewardsAe = (!rewardsQuery.isError && rewardsQuery.data) || Decimal.ZERO;
  const {
    thresholdReached,
    reachedCount: inviteesReachedCount,
    inProgressCount: inviteesInProgressCount,
    invitees: inviteeProgress,
  } = (!progressQuery.isError && progressQuery.data) || NO_PROGRESS;

  const failed = rewardsQuery.isError || progressQuery.isError;
  const loading = rewardsQuery.isPending || progressQuery.isPending;
  const updating = rewardsQuery.isFetching || progressQuery.isFetching;
  const refresh = () => {
    rewardsQuery.refetch();
    progressQuery.refetch();
  };

  const isEligibleForRewards = thresholdReached && accumulatedRewardsAe.gt(Decimal.ZERO);

  const onCollectReward = async () => {
    if (!activeAccount || !sdk || collectingReward || !isEligibleForRewards || updating) return;
    const account = activeAccount;

    setCollectingReward(true);
    setClaimed(false);
    setErrorMessage(null);

    try {
      const signer = pinSigner(sdk, account, isActiveAccount);
      const affiliationTreasury = await getAffiliationTreasury(signer);
      await affiliationTreasury.withdraw();
      setClaimed(true);

      await queryClient.invalidateQueries({ queryKey: rewardsKey(account) });
    } catch (error: any) {
      console.error('Failed to collect rewards:', error);

      if (
        error?.message?.includes('MINIMUM_ACCOUNTS_THRESHOLD_NOT_REACHED')
        || error?.message?.includes('MINIMUM_OF_4_ACCOUNTS_SHALL_BUY')
      ) {
        setErrorMessage(
          t('collectRewards.notEligibleError', { invitees: MIN_INVITEES, spent: MIN_SPENT_AE }),
        );
      } else {
        setErrorMessage(error?.message || t('collectRewards.collectError'));
      }
    } finally {
      setCollectingReward(false);
    }
  };

  const collectLabel = () => {
    if (collectingReward) return t('collectRewards.withdrawing');
    if (failed || loading) return t('inviteGuide.claimButton');
    if (!thresholdReached) return t('collectRewards.notEligibleYet');
    if (!isEligibleForRewards) return t('collectRewards.noRewardsYet');
    return t('inviteGuide.claimButton');
  };

  return (
    <section className="reward-box reward-balance">
      <header>
        <h2>
          <Wallet size={21} />
          {t('inviteGuide.balance')}
        </h2>
        <button className="reward-link" type="button" onClick={refresh} disabled={updating || collectingReward}>
          <RefreshCw size={16} />
          {t('inviteGuide.refresh')}
        </button>
      </header>
      {failed && <p role="alert" className="reward-error">{t('inviteGuide.unavailable')}</p>}
      {loading && !failed && <p role="status">{t('rewardsProgram.milestone1.loadingProgress')}</p>}
      {!loading && !failed && (
        <>
          <div className="reward-sum">
            <span>{t('inviteGuide.accrued')}</span>
            <LivePriceFormatter aePrice={accumulatedRewardsAe} watchPrice={false} className="gap-2 items-center text-2xl font-bold" />
          </div>
          <div className="reward-progress">
            <span>{t('collectRewards.progressToRewards')}</span>
            <strong>{t('collectRewards.reached', { reached: inviteesReachedCount, total: MIN_INVITEES })}</strong>
          </div>
          <div className="reward-meter" aria-hidden="true">
            {Array.from({ length: MIN_INVITEES }, (_, i) => <span className={i < inviteesReachedCount ? 'filled' : ''} key={i} />)}
          </div>
          <p>
            {thresholdReached ? t('collectRewards.eligibleToWithdraw') : t('collectRewards.moreInviteesNeeded', {
              count: Math.max(0, MIN_INVITEES - inviteesReachedCount),
              remaining: Math.max(0, MIN_INVITEES - inviteesReachedCount),
              amount: MIN_SPENT_AE,
            })}
          </p>
          {inviteesInProgressCount > 0 && <p>{t('collectRewards.stillAccumulating', { count: inviteesInProgressCount })}</p>}
          {inviteeProgress.length > 0 && (
            <details className="reward-people">
              <summary>{t('inviteGuide.people')}</summary>
              {inviteeProgress.slice(0, 6).map((item) => (
                <div key={item.address}>
                  <div className="reward-progress">
                    <bdi title={item.address} dir="ltr">{item.address}</bdi>
                    <strong>
                      {item.reached ? t('collectRewards.inviteeReached')
                        : t('collectRewards.inviteeProgress', { spent: item.spentAe.toString(2) === '10.00' ? item.spentAe.toStringWithoutPrecision() : item.spentAe.toString(2), total: MIN_SPENT_AE })}
                    </strong>
                  </div>
                  <progress value={item.progressPct} max={100} aria-label={item.address} />
                </div>
              ))}
              {inviteeProgress.length > 6 && <p>{t('collectRewards.moreCount', { extra: inviteeProgress.length - 6 })}</p>}
            </details>
          )}
        </>
      )}
      <p>{t('inviteGuide.window')}</p>
      {isEligibleForRewards && <p>{t('inviteGuide.confirm')}</p>}
      {errorMessage && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}
      {claimed && (
      <p className="reward-success" role="status">
        <Check size={17} />
        {t('inviteGuide.sent')}
      </p>
      )}
      <button
        type="button"
        onClick={onCollectReward}
        disabled={collectingReward || updating || !isEligibleForRewards}
        className="reward-action"
      >
        {collectingReward && <Spinner className="w-4 h-4" />}
        {collectLabel()}
      </button>
    </section>
  );
};

export default CollectRewardsCard;
