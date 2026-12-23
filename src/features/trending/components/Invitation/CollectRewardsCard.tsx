import React, { useState, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Encoded } from '@aeternity/aepp-sdk';
import { useTranslation, Trans } from 'react-i18next';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AlertCircle } from 'lucide-react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { getAffiliationTreasury } from '@/libs/affiliation';
import { Decimal } from '@/libs/decimal';
import { pinSigner } from '@/utils/pinSigner';
import LivePriceFormatter from '@/features/shared/components/LivePriceFormatter';
import Spinner from '@/components/Spinner';
import TrophyIcon from '@/svg/iconTrophy.svg?react';
import StarIcon from '@/svg/iconStar.svg?react';
import CelebrationIcon from '@/svg/iconCelebration.svg?react';

const MIN_INVITEES = 4;
const MIN_SPENT_AE = 10;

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
      Math.min(100, Number(spent.div(MIN_SPENT_AE).mul(100).toString(0))),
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

  const progressPercentage = Math.min(
    (inviteesReachedCount / MIN_INVITEES) * 100,
    100,
  );

  const isEligibleForRewards = thresholdReached && accumulatedRewardsAe.gt(Decimal.ZERO);

  const onCollectReward = async () => {
    if (!activeAccount || !sdk) return;
    const account = activeAccount;

    setCollectingReward(true);
    setErrorMessage(null);

    try {
      const signer = pinSigner(sdk, account, isActiveAccount);
      const affiliationTreasury = await getAffiliationTreasury(signer);
      await affiliationTreasury.withdraw();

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

  const collectButtonContent = useMemo(() => {
    if (collectingReward) {
      return (
        <div className="flex items-center justify-center gap-2">
          <Spinner className="w-4 h-4" />
          {t('collectRewards.withdrawing')}
        </div>
      );
    }
    if (!thresholdReached) return t('collectRewards.notEligibleYet');
    if (accumulatedRewardsAe.lte(Decimal.ZERO)) return t('collectRewards.noRewardsYet');
    return t('collectRewards.collectRewards');
  }, [collectingReward, thresholdReached, accumulatedRewardsAe, t]);

  return (
    <div className="ui-panel p-5 md:p-6 relative overflow-hidden animate-scaleIn">
      {/* Animated background glow */}
      <div className="absolute -top-20 -right-20 w-40 h-40 bg-cyan-500/10 rounded-full blur-3xl" />

      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center flex-shrink-0">
          <TrophyIcon className="w-5 h-5 text-cyan-400" />
        </div>
        {isEligibleForRewards && (
          <div className="animate-bounce">
            <StarIcon className="w-6 h-6 text-yellow-400" />
          </div>
        )}
      </div>

      <h3 className="m-0 text-lg md:text-xl font-semibold text-white mb-2 animate-slideDown">
        {t('collectRewards.title')}
      </h3>

      {/* Content */}
      <div className="flex flex-col lg:flex-row gap-8 lg:gap-12">
        {/* Description */}
        <div className="flex-1 space-y-4 text-sm text-white/70">
          <p className="m-0 leading-relaxed">
            <Trans
              t={t}
              i18nKey="collectRewards.description"
              values={{ invitees: MIN_INVITEES, spent: MIN_SPENT_AE }}
              components={{
                invitees: <span className="font-semibold text-white/80" />,
                spent: <span className="font-semibold text-white/80" />,
              }}
            />
          </p>
          <p className="text-xs text-white/60 m-0">
            {t('collectRewards.disclaimer')}
          </p>
        </div>

        {/* Progress and Actions */}
        <div className="flex-1 flex flex-col gap-5">
          {/* Progress */}
          <div className="flex flex-col gap-3 p-4 bg-white/[0.03] rounded-xl border border-white/5">
            <div className="flex justify-between items-center font-semibold text-sm flex-wrap gap-2">
              <span className="text-white/70">{t('collectRewards.progressToRewards')}</span>
              <span className="text-cyan-400 font-bold">
                {t('collectRewards.reached', { reached: inviteesReachedCount, total: MIN_INVITEES })}
              </span>
            </div>
            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-cyan-500 rounded-full transition-all duration-700 ease-out relative"
                style={{
                  width: `${progressPercentage}%`,
                  animation: progressPercentage > 0 ? 'progressFill 1s ease-out' : 'none',
                }}
              >
                {progressPercentage > 0 && (
                  <div className="absolute inset-0 bg-white/20 animate-shimmer" />
                )}
              </div>
            </div>
            <div className="font-medium text-white/40 text-xs">
              {thresholdReached
                ? t('collectRewards.eligibleToWithdraw')
                : t('collectRewards.moreInviteesNeeded', {
                  remaining: Math.max(0, MIN_INVITEES - inviteesReachedCount),
                  amount: MIN_SPENT_AE,
                })}
            </div>
            {!thresholdReached && inviteesInProgressCount > 0 && (
              <div className="text-xs text-white/30">
                {t('collectRewards.stillAccumulating', { count: inviteesInProgressCount })}
              </div>
            )}

            {!thresholdReached && inviteeProgress.length > 0 && (
              <div className="mt-2 space-y-2">
                {inviteeProgress.slice(0, 6).map((item) => (
                  <div key={item.address} className="bg-white/[0.03] rounded-lg border border-white/5 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-mono text-white/60 truncate">
                        {item.address}
                      </div>
                      <div className="text-xs text-white/40 whitespace-nowrap">
                        {item.reached
                          ? t('collectRewards.inviteeReached')
                          : t('collectRewards.inviteeProgress', { spent: item.spentAe.toString(2), total: MIN_SPENT_AE })}
                      </div>
                    </div>
                    <div className="mt-2 h-1.5 bg-white/10 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full relative ${item.reached ? 'bg-emerald-400' : 'bg-cyan-500'}`}
                        style={{
                          width: `${item.progressPct}%`,
                          animation: item.progressPct > 0 ? 'progressFill 1s ease-out' : 'none',
                        }}
                      >
                        {item.progressPct > 0 && (
                          <div className="absolute inset-0 bg-white/20 animate-shimmer" />
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {inviteeProgress.length > 6 && (
                  <div className="text-xs text-white/30">
                    {t('collectRewards.moreCount', { extra: inviteeProgress.length - 6 })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Rewards Display */}
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2 text-center p-4 bg-white/[0.03] rounded-xl border border-white/5">
              <span className="text-xs text-white/40 font-medium uppercase tracking-wider">
                {t('collectRewards.availableRewards')}
              </span>
              <LivePriceFormatter
                aePrice={Decimal.from(accumulatedRewardsAe.toString())}
                watchPrice={false}
                className="gap-2 items-center text-2xl md:text-3xl font-extrabold text-white"
              />
            </div>

            {errorMessage && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            )}

            <button
              type="button"
              onClick={onCollectReward}
              disabled={collectingReward || !isEligibleForRewards}
              className={`w-full p-3 md:p-4 text-sm font-semibold uppercase tracking-wider rounded-lg transition-all duration-200 relative overflow-hidden group ${isEligibleForRewards
                ? 'bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-white hover:-translate-y-0.5 hover:shadow-lg hover:shadow-cyan-500/25'
                : 'opacity-50 cursor-not-allowed bg-white/5 text-white/30'
              }`}
            >
              <span className="relative z-10 flex items-center justify-center gap-2">
                {isEligibleForRewards && <CelebrationIcon className="w-5 h-5" />}
                {collectButtonContent}
                {isEligibleForRewards && <TrophyIcon className="w-5 h-5 group-hover:animate-bounce" />}
              </span>
              {isEligibleForRewards && (
                <div className="absolute inset-0 bg-gradient-to-r from-cyan-600 to-blue-600 opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CollectRewardsCard;
