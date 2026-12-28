import { useState } from 'react';
import { useAtomValue } from 'jotai';
import {
  ArrowDownLeft, ArrowRight, ArrowUpRight, Check, Gift, Heart,
  Landmark, Megaphone, QrCode, ShieldCheck, Users, Wallet,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { currencyRatesLastErrorAtAtom, currencyRatesUpdatedAtAtom } from '@/atoms/currencyAtoms';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useCurrencies } from '@/hooks/useCurrencies';
import { useModal } from '@/hooks/useModal';
import { useXPostingReward } from '@/hooks/useXPostingReward';
import { Head } from '@/seo/Head';
import aeMark from '@/svg/aeternity-mark.svg';
import { CONFIG } from '@/config';
import '@/features/manifesto/ink.css';
import './GetAe.css';

const paths = [
  { id: 'earn-ae', name: 'earn', icon: Gift },
  { id: 'buy-ae', name: 'buy', icon: Landmark },
  { id: 'receive-ae', name: 'receive', icon: ArrowDownLeft },
] as const;

const gateMarket = 'https://www.gate.com/trade/AE_USDT';
const gateGuide = 'https://www.gate.com/how-to-buy/aeternity-ae';
const networkFees = 'https://docs.aeternity.com/aeternity-core-concepts/protocol/transactions/transaction-fees';

const earnOptions = [
  { icon: Megaphone, label: 'post', to: '/trends/invite?tab=x' },
  { icon: Heart, label: 'tips', to: '/?post=new' },
  { icon: Users, label: 'friends', to: '/trends/invite' },
] as const;

const EarnAe = () => {
  const { t } = useTranslation('buyAe');
  const {
    status, isOnboardingPaid, statusLoading, statusUnavailable,
  } = useXPostingReward();
  const postKey = statusLoading || statusUnavailable ? 'postCheck' : 'postText';
  return (
    <section id="earn-ae" className="ae-path ae-earn" aria-label={t('earn')}>
      {earnOptions.map(({ icon: Icon, label, to }) => (
        <Link to={to} key={label} aria-labelledby={`ae-${label}`} aria-describedby={`ae-${label}-text`}>
          <span className="ae-icon"><Icon size={22} aria-hidden="true" /></span>
          <div>
            <h2 id={`ae-${label}`}>{t(label)}</h2>
            <p id={`ae-${label}-text`}>
              {label === 'post'
                ? t(isOnboardingPaid ? 'morePosts' : postKey, {
                  followers: status?.min_followers_required ?? 100,
                  amount: status?.onboarding_amount_ae ?? 50,
                })
                : t(`${label}Text`)}
            </p>
          </div>
          <ArrowRight size={19} aria-hidden="true" />
        </Link>
      ))}
    </section>
  );
};

const BuyOnGate = () => {
  const { t } = useTranslation('buyAe');
  return (
    <section className="ae-path ae-buy" id="buy-ae" aria-label={t('buy')}>
      <ol>
        {['check', 'exchange', 'withdraw'].map((step, i) => (
          <li key={step}>
            <span className="ae-icon" aria-hidden="true">{`0${i + 1}`}</span>
            <div>
              <h2>{t(step)}</h2>
              <p>{t(`${step}Text`)}</p>
              {step === 'withdraw' && (
                <Link className="ae-link" to="#receive-ae">
                  {t('findAddress')}
                  <ArrowRight size={15} />
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="ae-actions">
        <a className="ae-action" href={gateMarket} target="_blank" rel="noopener noreferrer">
          {t('market')}
          <ArrowUpRight size={17} />
        </a>
        <a className="ae-link" href={gateGuide} target="_blank" rel="noopener noreferrer">
          {t('gateGuide')}
          <ArrowUpRight size={16} />
        </a>
      </div>
    </section>
  );
};

const ReceiveAe = () => {
  const { t } = useTranslation('buyAe');
  const { activeAccount } = useAeSdk();
  const { openModal } = useModal();
  return (
    <section className="ae-path ae-receive" id="receive-ae" aria-label={t('receive')}>
      <div>
        <span className="ae-icon"><Wallet size={23} aria-hidden="true" /></span>
        <h2>{t(activeAccount ? 'yourAddress' : 'yourWallet')}</h2>
        <p>{t(activeAccount ? 'addressText' : 'walletText')}</p>
        {activeAccount ? (
          <>
            <bdi dir="ltr">{activeAccount}</bdi>
            <button
              type="button"
              className="ae-action"
              onClick={() => openModal({ name: 'receive', props: { address: activeAccount } })}
            >
              <QrCode size={18} />
              {t('showAddress')}
            </button>
          </>
        ) : <ConnectWalletButton />}
      </div>
      <div>
        <h3>{t('invite')}</h3>
        <p>{t('inviteText')}</p>
      </div>
    </section>
  );
};

// Only display an estimate from a successful price poll in this session.
// In particular, a cached rate after a failed refresh isn't a current quote.
const AeValue = ({ amount, fallback }: { amount: number; fallback?: string }) => {
  const { i18n } = useTranslation('buyAe');
  const { currentCurrencyCode, currentCurrencyRate } = useCurrencies();
  const refreshed = useAtomValue(currencyRatesUpdatedAtAtom);
  const failed = useAtomValue(currencyRatesLastErrorAtAtom);
  if (!refreshed || failed >= refreshed || !Number.isFinite(currentCurrencyRate)
    || currentCurrencyRate <= 0) return fallback ? <span>{fallback}</span> : null;
  const value = (amount * currentCurrencyRate).toLocaleString(i18n.language, {
    maximumSignificantDigits: 4,
  });
  return <bdi dir="ltr">{`≈ ${value} ${currentCurrencyCode.toUpperCase()}`}</bdi>;
};

// This is a local estimate only. No wallet action or exchange order is created.
const AeCalculator = () => {
  const { t } = useTranslation('buyAe');
  const [amount, setAmount] = useState('10');
  const value = Number(amount.replace(',', '.'));
  return (
    <section className="ae-calculator sh-ink" aria-label={t('calculator')}>
      <header>
        <img src="/manifesto/tips.webp" alt="" />
        <h2 className="ink-title">{t('calculator')}</h2>
      </header>
      <div className="ae-convert">
        <label htmlFor="ae-amount">{t('amount')}</label>
        <div className="ae-field" dir="ltr">
          <input
            id="ae-amount"
            inputMode="decimal"
            autoComplete="off"
            maxLength={16}
            value={amount}
            onChange={(event) => {
              const next = event.target.value;
              if (/^\d*[.,]?\d*$/.test(next)) setAmount(next);
            }}
          />
          AE
        </div>
        <div className="ae-presets" dir="ltr">
          {[10, 50, 100, 1000].map((n) => (
            <button key={n} type="button" aria-pressed={value === n} onClick={() => setAmount(String(n))}>
              {n}
            </button>
          ))}
        </div>
        <div className="ae-result">
          <span>{t('estimate')}</span>
          <output htmlFor="ae-amount" aria-label={t('estimate')}>
            {value > 0 ? <AeValue amount={value} fallback={t('offline')} /> : '—'}
          </output>
        </div>
        <p>{t('excludingFees')}</p>
      </div>
    </section>
  );
};

const AeHelp = () => {
  const { t } = useTranslation('buyAe');
  return (
    <section className="ae-help" id="before-you-buy" aria-label={t('safety')}>
      <div className="ae-safety">
        <ShieldCheck size={24} aria-hidden="true" />
        <div>
          <h3>{t('safety')}</h3>
          <p>{t('safeText')}</p>
        </div>
      </div>
      {['fee', 'keep', 'risk'].map((key) => (
        <details key={key}>
          <summary>{t(`${key}Q`)}</summary>
          <p>{t(`${key}A`)}</p>
          {key === 'fee' && (
            <a className="ae-link" href={networkFees} target="_blank" rel="noopener noreferrer">
              {t('feesGuide')}
              <ArrowUpRight size={16} />
            </a>
          )}
        </details>
      ))}
    </section>
  );
};

const BuyAe = () => {
  const { t } = useTranslation('buyAe');
  const { hash } = useLocation();
  const { activeNetwork } = useAeSdk();
  const mainnet = CONFIG.NETWORK === 'ae_mainnet' && activeNetwork.networkId === 'ae_mainnet';
  const current = paths.find(({ id }) => hash === `#${id}`) ?? paths[0];
  return (
    <main className="get-ae-page">
      <Head title={t('pageTitle')} description={t('pageDescription')} canonicalPath="/get-ae" ogImage="/manifesto/get-ae.webp" />
      <header className="ae-cover sh-ink">
        <div className="ink-space" />
        <img src="/manifesto/get-ae.webp" fetchPriority="high" alt="" />
        <div>
          <div className="ae-caption">
            <img src={aeMark} alt="" />
            æternity
          </div>
          <h1 className="ink-title">{t('title')}</h1>
          <p>{t('lead')}</p>
          <p className="ae-free">
            <Check size={16} aria-hidden="true" />
            {t('free')}
          </p>
        </div>
      </header>

      <div className="ae-toolbar">
        <nav aria-label={t('title')}>
          {paths.map(({ name, id, icon: Icon }) => (
            <Link key={id} to={`#${id}`} aria-current={id === current.id ? 'location' : undefined}>
              <Icon size={18} aria-hidden="true" />
              {t(name)}
            </Link>
          ))}
        </nav>
        <div className="ae-price" dir="ltr">
          <span>1 AE</span>
          <AeValue amount={1} />
        </div>
      </div>
      <div className="ae-panels">
        {current.name === 'earn' && <EarnAe />}
        {current.name !== 'earn' && !mainnet && (
          <section className="ae-path ae-warning" role="status">
            <ShieldCheck size={28} />
            <p>{t('testnet')}</p>
          </section>
        )}
        {current.name === 'buy' && mainnet && <BuyOnGate />}
        {current.name === 'receive' && mainnet && <ReceiveAe />}
        <AeCalculator />
      </div>
      <AeHelp />
    </main>
  );
};

export default BuyAe;
