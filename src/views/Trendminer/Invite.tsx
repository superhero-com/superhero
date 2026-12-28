import {
  ArrowDown, ArrowUpRight, Gift, Megaphone, Ticket, Users,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  CollectRewardsCard, InvitationList, InviteAndEarnCard, RewardsProgram,
} from '@/features/trending/components/Invitation';
import InviteGuide from '@/features/trending/components/Invitation/InviteGuide';
import { useAeSdk } from '@/hooks/useAeSdk';
import '@/features/manifesto/ink.css';
import '@/features/trending/components/Invitation/Rewards.css';

const Invite = () => {
  const { t } = useTranslation('trending');
  const { activeAccount } = useAeSdk();
  const [params] = useSearchParams();
  const posting = params.get('tab') === 'x';

  return (
    <main className="sh-rewards">
      <header className="reward-cover sh-ink">
        <div className="ink-space" />
        <img src={posting ? '/manifesto/signal.webp' : '/manifesto/rewards.webp'} alt="" fetchPriority="high" />
        <div>
          <p className="reward-kicker">
            <Gift size={17} />
            {t('inviteView.heroRewards')}
          </p>
          <h1 className="ink-title">{t(posting ? 'inviteGuide.xTitle' : 'inviteGuide.title')}</h1>
          <p>{t(posting ? 'inviteGuide.xLead' : 'inviteGuide.lead')}</p>
        </div>
      </header>
      <nav className="reward-switch" aria-label={t('inviteView.heroRewards')}>
        <Link to="/trends/invite" aria-current={!posting ? 'page' : undefined}>
          <Users size={18} />
          {t('inviteGuide.invites')}
        </Link>
        <Link to="?tab=x" aria-current={posting ? 'page' : undefined}>
          <Megaphone size={18} />
          {t('rewardsProgram.milestone1.postOnX')}
        </Link>
        {!posting && activeAccount && (
          <button type="button" className="reward-link" onClick={() => document.getElementById('invite-guide')?.focus()}>
            {t('inviteView.howItWorks')}
            <ArrowDown size={15} />
          </button>
        )}
      </nav>
      {posting ? <RewardsProgram key={activeAccount} /> : (
        <>
          {!activeAccount && <InviteGuide />}
          <div className={activeAccount ? 'reward-grid' : 'reward-preview'}>
            <InviteAndEarnCard />
            {activeAccount && <CollectRewardsCard key={activeAccount} />}
          </div>
          {activeAccount && (
            <>
              <InvitationList />
              <InviteGuide />
            </>
          )}
          <section className="reward-help">
            <details>
              <summary>{t('inviteGuide.privateQ')}</summary>
              <p>{t('inviteGuide.privateA')}</p>
            </details>
            <details>
              <summary>{t('inviteGuide.ratesQ')}</summary>
              <p>{t('inviteGuide.ratesA')}</p>
              <Link to="/trends/tokens/MUSIC" className="reward-link">
                <Ticket size={16} />
                #MUSIC
                <ArrowUpRight size={15} />
              </Link>
            </details>
            <details>
              <summary>{t('inviteGuide.expiryQ')}</summary>
              <p>{t('inviteGuide.expiryA')}</p>
            </details>
          </section>
        </>
      )}
      <details className="reward-terms">
        <summary>{t('inviteGuide.terms')}</summary>
        <p>{t('inviteView.disclaimer')}</p>
      </details>
    </main>
  );
};

export default Invite;
