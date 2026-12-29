import type { ReactNode } from 'react';
import { useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { FlaskConical, Settings2, ArrowRight } from 'lucide-react';
import { useExperimentalDex } from '@/hooks/useExperimentalDex';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { Head } from '@/seo/Head';
import './Exchange.css';

const ExperimentalDex = ({ children }: { children: ReactNode }) => {
  const [enabled] = useExperimentalDex();
  const openSettings = useSetAtom(contentSettingsOpenAtom);
  const { t } = useTranslation('dex');
  if (enabled) return children;
  return (
    <main className="exchange-locked">
      <Head title={t('lab.off')} description={t('lab.locked')} />
      <div className="exchange-art" aria-hidden="true" />
      <div className="exchange-locked__body">
        <span className="exchange-kicker">
          <FlaskConical aria-hidden size={16} />
          {t('lab.experimental')}
        </span>
        <h1>{t('lab.off')}</h1>
        <p>{t('lab.locked')}</p>
        <button type="button" className="exchange-action" onClick={() => openSettings(true)}>
          <Settings2 aria-hidden size={18} />
          {t('lab.settings')}
        </button>
        <aside>
          <strong>{t('lab.hashtags')}</strong>
          <p>{t('lab.community')}</p>
          <Link to="/trends/tokens/MUSIC">
            {t('lab.music')}
            <ArrowRight aria-hidden size={16} />
          </Link>
        </aside>
      </div>
    </main>
  );
};

export default ExperimentalDex;
