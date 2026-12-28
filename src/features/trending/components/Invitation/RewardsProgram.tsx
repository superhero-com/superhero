import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  ArrowUpRight, Check, Clock, Flame, Gift, Loader2, RefreshCw, Send, UserCheck, Wallet,
} from 'lucide-react';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { useXPostingReward } from '../../../../hooks/useXPostingReward';
import { profileEditPath } from '../../../../hooks/useProfileEditDeepLink';
import { useAeSdk } from '../../../../hooks/useAeSdk';
import { openXComposeIntent } from '../../../../utils/openXLink';
import { toAe } from '../../../../utils/bondingCurve';
import { usePendingXLinkChange } from '../../../../hooks/useXLinkChanges';
import { XLinkChangePending } from '../../../../components/XLinkChangePending';
import { RewardHistory } from './RewardHistory';
import { utcClock } from '../../../../utils/utcClock';

const POST_TOTAL = 10;
const STREAK_TOTAL = 10;

const formatCooldown = (nextCheckAt: Date) => {
  const diff = Math.max(0, nextCheckAt.getTime() - Date.now());
  const hours = Math.floor(diff / 3_600_000);
  const mins = Math.floor((diff % 3_600_000) / 60_000);
  if (hours + mins === 0) return '<1m';
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
};

const checkLabel = (loading: boolean, blocked: boolean, next: Date | null, t: TFunction<'trending'>) => {
  if (loading) return t('rewardsProgram.check.checking');
  if (blocked && next) return t('rewardsProgram.check.checkIn', { time: formatCooldown(next) });
  return t('rewardsProgram.check.checkRewards');
};

// Its own component so the minute tick re-renders this line, not the whole page.
const StreakRule = () => {
  const { t } = useTranslation('trending');
  const [time, setTime] = useState(utcClock);

  useEffect(() => {
    let timeoutId: number;
    const scheduleTick = () => {
      timeoutId = window.setTimeout(() => {
        setTime(utcClock());
        scheduleTick();
      }, 60_000 - (Date.now() % 60_000));
    };
    scheduleTick();
    return () => window.clearTimeout(timeoutId);
  }, []);

  return (
    <p className="reward-rule">
      {t('rewardsProgram.milestone2.streakRule', { time })}
    </p>
  );
};

const RewardsProgram = () => {
  const { t } = useTranslation('trending');
  const navigate = useNavigate();
  const { activeAccount } = useAeSdk();
  const {
    status: rewardData,
    referralLink,
    statusLoading,
    statusUnavailable,
    refresh,
    checkLoading,
    linkLoading,
    error,
    canCheck,
    nextCheckAt,
    fetchReferralLink,
    runRewardCheck,
    // Take the derived flags from the hook rather than recomputing them here:
    // this page and the onboarding cards used to hold two copies of the same
    // expression, which is one edit away from disagreeing about the same user.
    isXLinked,
    isOnboardingPaid,
  } = useXPostingReward();
  // A link or unlink still on its way: the status below still shows the state
  // from before it, so say what is happening and don't offer "Link X" again.
  const pendingXChange = usePendingXLinkChange(activeAccount);

  // --- derived state ---
  // "Referral posts rewarded" — always use per_post_total_paid_count, never qualified_posts_count.
  const rewardedPostCount = rewardData?.per_post_total_paid_count ?? 0;
  const streakDays = rewardData?.current_streak_days ?? 0;
  const tierAe = rewardData?.tier_amount_ae ?? 0;

  // What was actually paid, from the amounts the API records per program.
  //
  // This used to be `(paid ? 50 : 0) + rewardedPosts * currentTier`, which was
  // wrong three ways: it hardcoded an onboarding figure the server is free to
  // change, it repriced every historical post at today's follower tier (so
  // crossing a tier boundary silently rewrote past earnings), and it left
  // streak bonuses out of the total altogether.
  //
  // Falls back to the old estimate when the fields are absent, so a frontend
  // deployed ahead of the API shows the previous number rather than zero.
  const perPostPaidAe = rewardData?.per_post_total_paid_aettos
    ? toAe(rewardData.per_post_total_paid_aettos)
    : rewardedPostCount * tierAe;
  const streakPaidAe = rewardData?.streak_bonus_total_paid_aettos
    ? toAe(rewardData.streak_bonus_total_paid_aettos)
    : 0;
  const onboardingPaidAe = isOnboardingPaid
    ? Number(rewardData?.onboarding_amount_ae ?? 50)
    : 0;
  const totalEarned = onboardingPaidAe + perPostPaidAe + streakPaidAe;

  const { t: copy } = useTranslation('trending', { keyPrefix: 'inviteGuide' });
  const minFollowers = rewardData?.min_followers_required ?? 100;
  const welcome = rewardData?.onboarding_amount_ae ?? 50;
  const streakGoal = rewardData?.streak_required || STREAK_TOTAL;
  const ready = isXLinked && isOnboardingPaid;
  const delayed = nextCheckAt?.getTime() ?? 0;
  const [, tick] = useState(0);

  // Keep the check action in sync if the cooldown ends while this page is open.
  useEffect(() => {
    if (!delayed || canCheck) return undefined;
    let id: number;
    const update = () => {
      const left = delayed - Date.now();
      id = window.setTimeout(() => {
        tick((value) => value + 1);
        if (delayed > Date.now()) update();
      }, Math.min(60_000, Math.max(1, left)));
    };
    update();
    return () => window.clearTimeout(id);
  }, [delayed, canCheck]);

  const post = async () => {
    // Only the X program's public URL belongs in the post. Funded invites are private.
    const link = ready ? referralLink || (await fetchReferralLink())?.link : 'https://superhero.com';
    if (link) openXComposeIntent(copy('postText', { link }));
  };

  const actions = () => {
    if (!activeAccount) return <ConnectWalletButton />;
    if (pendingXChange) return <XLinkChangePending change={pendingXChange} />;
    if (statusLoading && !rewardData) return <p role="status">{t('rewardsProgram.milestone1.loadingProgress')}</p>;
    if (statusUnavailable && !rewardData) {
      return (
        <>
          <p role="alert" className="reward-error">{copy('unavailable')}</p>
          <button type="button" className="reward-action" onClick={refresh}>{copy('refresh')}</button>
        </>
      );
    }
    if (!isXLinked) {
      return (
        <button type="button" className="reward-action" onClick={() => navigate(profileEditPath(activeAccount, 'x'))}>
          {t('rewardsProgram.milestone1.linkX')}
          <ArrowUpRight size={18} />
        </button>
      );
    }
    return (
      <div className="reward-actions">
        <button type="button" className="reward-action" disabled={linkLoading || checkLoading} onClick={post}>
          {linkLoading ? t('rewardsProgram.milestone2.openingWallet') : t('rewardsProgram.milestone1.postOnX')}
          <ArrowUpRight size={17} />
        </button>
        <button
          type="button"
          className="reward-outline"
          onClick={runRewardCheck}
          disabled={!canCheck || checkLoading || linkLoading}
        >
          {checkLoading && <Loader2 className="animate-spin" size={17} />}
          {!checkLoading && (!canCheck ? <Clock size={17} /> : <RefreshCw size={17} />)}
          {checkLabel(checkLoading, !canCheck, nextCheckAt, t)}
        </button>
      </div>
    );
  };

  return (
    <>
      <div className="reward-grid reward-posts">
        <section className="reward-steps">
          <ol>
            <li>
              <span>{isXLinked ? <Check /> : <UserCheck />}</span>
              <div>
                <h2>{t('rewardsProgram.milestone1.step1')}</h2>
                <p>{copy('followers', { amount: minFollowers })}</p>
              </div>
            </li>
            <li>
              <span><Send /></span>
              <div>
                <h2>{t('rewardsProgram.milestone1.step2')}</h2>
                <p>{copy(ready ? 'public' : 'first')}</p>
              </div>
            </li>
            <li>
              <span><Wallet /></span>
              <div>
                <h2>{t('rewardsProgram.check.checkRewards')}</h2>
                <p>{copy('auto')}</p>
              </div>
            </li>
          </ol>
          {(error || rewardData?.error) && <p role="alert" className="reward-error">{error || rewardData?.error}</p>}
          {actions()}
        </section>

        <section className="reward-box reward-offer">
          <h2>
            <Gift size={22} />
            {copy('xEarnings')}
          </h2>
          {totalEarned > 0 && (
            <p className="reward-success">{t('rewardsProgram.aeEarned', { amount: totalEarned })}</p>
          )}
          <div>
            <h3>
              {copy('welcome', { amount: welcome })}
              {isOnboardingPaid && <Check size={17} />}
            </h3>
            <p>{copy('welcomeBody')}</p>
          </div>
          <div>
            <h3>{copy('paidPosts')}</h3>
            <p>{copy('public')}</p>
            {tierAe > 0 && (
            <p>
              {t('rewardsProgram.milestone2.yourTier', { amount: tierAe })}
              {' '}
              {rewardData?.follower_count != null && t('rewardsProgram.milestone2.yourTierFollowers', { followers: rewardData.follower_count.toLocaleString() })}
            </p>
            )}
            {rewardedPostCount > 0 && <p>{copy('count', { amount: rewardedPostCount })}</p>}
            <details>
              <summary>{copy('tiers')}</summary>
              <p>{copy('tierBody')}</p>
            </details>
          </div>
          <div>
            <h3>
              <Flame size={18} />
              {copy('bonus', { days: streakGoal })}
            </h3>
            {streakDays > 0 && <p>{t('rewardsProgram.milestone2.currentStreak', { days: streakDays, total: streakGoal })}</p>}
            {ready && !streakDays && rewardedPostCount < POST_TOTAL && <p>{t('rewardsProgram.milestone2.streakNone')}</p>}
            <StreakRule />
          </div>
        </section>
      </div>
      <RewardHistory address={activeAccount} showEmpty={isXLinked} className="reward-history" />
    </>
  );
};

export default RewardsProgram;
