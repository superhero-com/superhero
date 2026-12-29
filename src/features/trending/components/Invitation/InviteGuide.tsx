import { useState } from 'react';
import {
  ArrowDown, ArrowRight, ArrowUpRight, Check, Gift, Headphones, Link2,
  LockKeyhole, LockKeyholeOpen, RotateCcw, Wallet, Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAeSdk } from '@/hooks/useAeSdk';
import { DIRECT_RATE_PERCENT, MIN_INVITEES, MIN_SPENT_AE } from './inviteRules';

const steps = [
  { title: 'send', text: 'sendBody', icon: Link2 },
  { title: 'earn', text: 'earnBody', icon: Zap },
  { title: 'claim', text: 'claimBody', icon: Wallet },
];

// This ticket is a self-contained walkthrough. Only a simulated reward is ever claimed.
const MusicTicket = () => {
  const { t, i18n } = useTranslation('trending', { keyPrefix: 'inviteGuide' });
  const [stage, setStage] = useState<'waiting' | 'ready' | 'done'>('waiting');
  const done = stage === 'done';
  const locked = stage === 'waiting';
  const count = locked ? MIN_INVITEES - 1 : MIN_INVITEES;
  const total = ((count * MIN_SPENT_AE * DIRECT_RATE_PERCENT) / 100)
    .toLocaleString(i18n.language, { minimumFractionDigits: 2 });
  const next = {
    waiting: {
      step: 'ready', label: 'add', icon: ArrowRight, hint: 'waiting', badge: LockKeyhole,
    },
    ready: {
      step: 'done', label: 'practice', icon: Wallet, hint: 'unlocked', badge: LockKeyholeOpen,
    },
    done: {
      step: 'waiting', label: 'reset', icon: RotateCcw, hint: 'done', badge: Check,
    },
  } as const;
  const {
    label, step, icon: Icon, hint, badge: Badge,
  } = next[stage];

  return (
    <section className="reward-ticket sh-ink" aria-label={t('demo')}>
      <header>
        <img src="/manifesto/music.webp" alt="" />
        <div>
          <span className="reward-kicker">{t('demo')}</span>
          <Link className="ink-title" to="/trends/tokens/MUSIC" dir="ltr">
            #MUSIC
            <ArrowUpRight size={24} />
          </Link>
        </div>
      </header>
      <div className="ticket-body">
        <p>{t('scenario', { amount: MIN_SPENT_AE })}</p>
        <div className="ticket-stamps" aria-hidden="true">
          {Array.from({ length: MIN_INVITEES }, (_, i) => (
            <span key={i} className={i < count ? 'punched' : ''}>
              <Headphones size={18} />
              {i < count ? `${MIN_SPENT_AE} AE` : '—'}
            </span>
          ))}
        </div>
        <div className="ticket-result" aria-live="polite" aria-atomic="true">
          <div>
            <strong>
              <Badge size={16} />
              {t(hint, { count, total: MIN_INVITEES })}
            </strong>
            <small>{t(done ? 'noTransfer' : 'gross')}</small>
          </div>
          <bdi dir="ltr">
            {total}
            {' '}
            AE
          </bdi>
        </div>
        <button type="button" className="reward-action" onClick={() => setStage(step)}>
          {t(label)}
          <Icon size={17} />
        </button>
      </div>
    </section>
  );
};

const InviteGuide = () => {
  const { t } = useTranslation('trending', { keyPrefix: 'inviteGuide' });
  const { activeAccount } = useAeSdk();
  const start = () => {
    const form = document.getElementById('invite-form');
    form?.scrollIntoView?.({ block: 'center' });
    form?.querySelector('input')?.focus({ preventScroll: true });
  };
  return (
    <div className="reward-grid reward-tour" tabIndex={-1} id="invite-guide">
      <section className="reward-steps">
        <ol>
          {steps.map(({ title, text, icon: Icon }) => (
            <li key={title}>
              <span><Icon size={23} aria-hidden="true" /></span>
              <div>
                <h2>{t(title, { rate: DIRECT_RATE_PERCENT })}</h2>
                <p>{t(text, { total: MIN_INVITEES, amount: MIN_SPENT_AE })}</p>
              </div>
            </li>
          ))}
        </ol>
        {!activeAccount && (
          <div className="reward-actions">
            <button type="button" className="reward-action" onClick={start}>
              <Gift size={17} />
              {t('start')}
              <ArrowDown size={16} />
            </button>
            <Link to="/get-ae" className="reward-link">
              {t('getAe')}
              <ArrowUpRight size={16} />
            </Link>
          </div>
        )}
      </section>
      <MusicTicket />
    </div>
  );
};

export default InviteGuide;
