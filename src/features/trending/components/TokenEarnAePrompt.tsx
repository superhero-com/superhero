/**
 * "Earn AE" prompt on token pages.
 *
 * Shown only to visitors who have no AE: signed out, or signed in with an empty balance.
 * Points them at the X rewards program, with the one next step that fits where they are:
 * start (signed out), link X, post for the welcome reward, or keep posting for per-post
 * rewards. Inline, never a pop-up, and closable on this device.
 */
import { useCallback, useId, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAtomValue } from 'jotai';
import { Gift, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { balanceAtom } from '@/atoms/walletAtoms';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useXPostingReward } from '@/hooks/useXPostingReward';
import { profileEditPath } from '@/hooks/useProfileEditDeepLink';
import { track } from '@/lib/journey';

export const TOKEN_EARN_PROMPT_DISMISSED_KEY = 'sh:token-earn-prompt-dismissed';

// Closed on this page load; holds even where the storage write fails.
let dismissedThisSession = false;
const listeners = new Set<() => void>();

function isDismissed(): boolean {
  if (dismissedThisSession) return true;
  try {
    return window.localStorage.getItem(TOKEN_EARN_PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function dismissPrompt(): void {
  dismissedThisSession = true;
  try {
    window.localStorage.setItem(TOKEN_EARN_PROMPT_DISMISSED_KEY, '1');
  } catch { /* closed for this page load only */ }
  listeners.forEach((notify) => notify());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test hook. */
export function resetTokenEarnPromptForTests(): void {
  dismissedThisSession = false;
}

type Stage = 'start' | 'linkX' | 'firstPost' | 'perPost';

const DEFAULT_WELCOME_AE = 50;

const TokenEarnAePrompt = ({ className }: { className?: string }) => {
  const { t } = useTranslation('trending');
  const navigate = useNavigate();
  const { activeAccount } = useAeSdk();
  const {
    status,
    statusLoading,
    statusUnavailable,
    isXLinked,
    onboardingComplete,
  } = useXPostingReward();
  const balances = useAtomValue(balanceAtom);
  const dismissed = useSyncExternalStore(subscribe, isDismissed, () => false);
  const titleId = useId();

  let stage: Stage = 'start';
  if (activeAccount) {
    if (!isXLinked) stage = 'linkX';
    else if (!onboardingComplete) stage = 'firstPost';
    else stage = 'perPost';
  }

  const handleAction = useCallback(() => {
    track('earn_ae_card_click');
    if (stage === 'linkX' && activeAccount) {
      navigate(profileEditPath(activeAccount, 'x'));
      return;
    }
    navigate('/trends/invite?tab=x');
  }, [activeAccount, navigate, stage]);

  if (dismissed) return null;
  if (activeAccount) {
    // Only for an empty wallet. Until the balance has loaded it is unknown, so stay hidden
    // rather than flash the prompt at someone who already holds AE.
    const balance = balances?.[activeAccount];
    if (balance == null || Number(balance) !== 0) return null;
  }
  // Signed in: wait for the reward status, and stay quiet if it can't be read, rather than
  // offering a step the account already finished.
  if (activeAccount && ((statusLoading && !status) || (statusUnavailable && !status))) return null;

  const welcomeAe = Number(status?.onboarding_amount_ae) > 0
    ? Number(status?.onboarding_amount_ae)
    : DEFAULT_WELCOME_AE;
  const body = stage === 'perPost'
    ? t('tokenEarnPrompt.bodyPerPost')
    : t('tokenEarnPrompt.body', { amount: welcomeAe });

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        'relative rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/10 to-cyan-500/5 p-4',
        className,
      )}
      data-testid="token-earn-prompt"
    >
      <button
        type="button"
        onClick={dismissPrompt}
        className="absolute top-2 right-2 flex h-11 w-11 items-center justify-center rounded-lg text-white/50 hover:bg-white/10 hover:text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--neon-teal)]"
        aria-label={t('tokenEarnPrompt.dismiss')}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/15" aria-hidden="true">
          <Gift className="h-4 w-4 text-emerald-300" />
        </div>
        <div className="min-w-0">
          <h3 id={titleId} className="m-0 pr-10 pt-2 text-base font-semibold text-white">
            {t('tokenEarnPrompt.title')}
          </h3>
          <p className="mt-1 mb-0 text-sm leading-relaxed text-white/70">{body}</p>
        </div>
      </div>
      <Button
        type="button"
        onClick={handleAction}
        className="mt-3 min-h-11 w-full rounded-xl bg-emerald-400 text-sm font-semibold text-[#0a0a0f] hover:bg-emerald-300 focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a0f]"
      >
        {t(`tokenEarnPrompt.cta.${stage}`)}
      </Button>
    </section>
  );
};

export default TokenEarnAePrompt;
