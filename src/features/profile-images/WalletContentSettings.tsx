import { useEffect } from 'react';
import { ShieldCheck, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useViewerAccess } from './useViewerAccess';

/** The wallet preference saves immediately, independently of the local settings draft. */
export const WalletContentSettings = () => {
  const { t } = useTranslation('common');
  const {
    session, verified, busy, error, toggle, refresh,
  } = useViewerAccess();

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <section className="content-prefs__wallet" aria-labelledby="wallet-content-title">
      <h3 id="wallet-content-title">
        <Wallet size={19} aria-hidden="true" />
        {t('viewer.settings')}
      </h3>
      {verified ? (
        <button
          type="button"
          role="switch"
          className="content-prefs__row"
          aria-describedby="nsfw-scope"
          aria-checked={!!session}
          disabled={busy}
          onClick={toggle}
        >
          <span>{t('viewer.show')}</span>
          <span className="content-prefs__switch" aria-hidden="true" />
        </button>
      ) : <p className="content-prefs__prompt">{t('viewer.show')}</p>}
      <p id="nsfw-scope">{t('viewer.scope')}</p>
      {!verified && (
        <button
          type="button"
          className="content-prefs__verify"
          disabled={busy}
          onClick={toggle}
          aria-describedby="nsfw-scope"
        >
          <ShieldCheck size={17} aria-hidden="true" />
          {t(busy ? 'viewer.confirm' : 'viewer.verify')}
        </button>
      )}
      {error && <p role="alert">{t('viewer.failed')}</p>}
    </section>
  );
};
