import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAtomValue, useSetAtom } from 'jotai';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ChevronDown, FlaskConical, Languages, ListFilter, PanelsTopLeft, RotateCcw, SlidersHorizontal, X,
} from 'lucide-react';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { AnalyticsConsentSettings } from '@/components/AnalyticsConsentBanner';
import { WalletContentSettings } from '@/features/profile-images/WalletContentSettings';
import { QuickApprovalSettings } from '@/features/wallet/components/QuickApprovalSettings';
import { indexForAddress } from '@/features/wallet/manifest-store';
import { SUPPORTED_LANGUAGES } from '@/i18n';
import { useStatsPreference } from '@/hooks/useStatsPreference';
import { isDexPath, useExperimentalDex } from '@/hooks/useExperimentalDex';
import { useFeedTour } from '@/hooks/useFeedTour';
import {
  contentSettingsOpenAtom, useContentSettings, weightKeys, type ContentSettings,
  type WeightKey, type WeightValue,
} from '@/hooks/useContentSettings';
import './ContentSettingsDialog.css';

const ContentSettingsDialog = () => {
  const { t, i18n } = useTranslation('social');
  const setOpen = useSetAtom(contentSettingsOpenAtom);
  const settings = useContentSettings();
  const address = useAtomValue(activeAccountAtom);
  const signedIn = !!address;
  const tour = useFeedTour(signedIn);
  const location = useLocation();
  const navigate = useNavigate();
  // Storage can hydrate on mount. Follow the saved values until the first edit.
  const [edited, setDraft] = useState<ContentSettings | null>(null);
  const [tourChoice, setShowTour] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useExperimentalDex();
  const [choice, setChoice] = useState<boolean | null>(null);
  const experimental = choice ?? enabled;
  const [stats, setStats] = useStatsPreference();
  const [statsChoice, setStatsChoice] = useState<boolean | null>(null);
  const showStats = statsChoice ?? stats;
  const draft = edited ?? settings;
  const showTour = tourChoice ?? tour.visible;
  const changeWeight = (key: WeightKey, value: WeightValue) => {
    const weights = { ...draft.weights };
    if (value === 'med') delete weights[key];
    else weights[key] = value;
    setDraft({ ...draft, weights });
  };
  const apply = () => {
    if (edited) settings.save(draft);
    if (showStats !== stats) setStats(showStats);
    if (enabled !== experimental) setEnabled(experimental);
    if (showTour !== tour.visible) tour.setVisible(showTour);
    const params = new URLSearchParams(location.search);
    // Allow the new default to take effect if an earlier tab set an explicit sort.
    if (location.pathname === '/' && params.has('sortBy') && draft.order !== settings.order) {
      params.delete('sortBy');
      navigate({ search: params.toString() }, { replace: true, preventScrollReset: true });
    }
    setOpen(false);
  };

  return (
    <Dialog.Root open onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="content-prefs-backdrop" />
        <Dialog.Content className="content-prefs" dir={i18n.dir()}>
          <header>
            <div>
              <Dialog.Title>{t('common:nav.settings')}</Dialog.Title>
              <Dialog.Description>{t('settings.scope')}</Dialog.Description>
            </div>
            <Dialog.Close type="button" aria-label={t('common:buttons.close')}>
              <X size={20} aria-hidden="true" />
            </Dialog.Close>
          </header>

          <div className="content-prefs__body">
            <label className="content-prefs__row" htmlFor="content-language">
              <Languages size={19} aria-hidden="true" />
              <span>{t('settings.language')}</span>
              <span className="content-prefs__language">
                <select
                  id="content-language"
                  value={draft.language ?? ''}
                  onChange={(event) => setDraft({
                    ...draft, language: (event.target.value || undefined) as ContentSettings['language'],
                  })}
                >
                  <option value="">{t('settings.automatic')}</option>
                  <option value="all">{t('common:postLanguageFilter.allLanguages')}</option>
                  {SUPPORTED_LANGUAGES.map(({ code, label }) => (
                    <option key={code} value={code} lang={code}>{label}</option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            </label>
            <div className="content-prefs__row">
              <ListFilter size={19} aria-hidden="true" />
              <span>{t('settings.order')}</span>
              <div role="group" aria-label={t('settings.order')} className="content-prefs__options">
                {([undefined, 'popular', 'latest'] as const).map((order) => (
                  <button
                    key={order || 'default'}
                    type="button"
                    aria-pressed={order === draft.order}
                    onClick={() => setDraft({ ...draft, order })}
                  >
                    {t(order ? `sortControls.${order}` : 'settings.default')}
                  </button>
                ))}
              </div>
            </div>

            <details>
              <summary className="content-prefs__row">
                <SlidersHorizontal size={19} aria-hidden="true" />
                <span>{t('settings.customize')}</span>
                <ChevronDown size={18} aria-hidden="true" />
              </summary>
              <p>{t('settings.explain')}</p>
              {weightKeys.map((key) => {
                const label = t(`sortControls.weights.${key}`);
                return (
                  <div className="content-prefs__row content-prefs__weight" key={key}>
                    <span>{label}</span>
                    <div className="content-prefs__options" role="group" aria-label={label}>
                      {(['low', 'med', 'high'] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={value === (draft.weights[key] ?? 'med')}
                          onClick={() => changeWeight(key, value)}
                        >
                          {t(`sortControls.weightValues.${value}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </details>

            <button
              type="button"
              className="content-prefs__row"
              role="switch"
              aria-checked={showTour}
              onClick={() => setShowTour(!showTour)}
            >
              <PanelsTopLeft size={19} aria-hidden="true" />
              <span>{t('settings.tour')}</span>
              <span className="content-prefs__switch" aria-hidden="true" />
            </button>
            <AnalyticsConsentSettings />
            {address && indexForAddress(address) !== null && (
              <QuickApprovalSettings key={address} address={address} />
            )}
            {signedIn && <WalletContentSettings />}
            <details open={isDexPath(location.pathname) || location.pathname === '/stats'} className="content-prefs__advanced">
              <summary className="content-prefs__row">
                <FlaskConical size={19} aria-hidden="true" />
                <span>{t('dex:lab.advanced')}</span>
                <ChevronDown size={18} aria-hidden="true" />
              </summary>
              <button
                type="button"
                className="content-prefs__row"
                role="switch"
                aria-checked={showStats}
                aria-describedby="stats-setting-help"
                onClick={() => setStatsChoice(!showStats)}
              >
                <span>{t('common:pulse.enable')}</span>
                <span className="content-prefs__switch" aria-hidden="true" />
              </button>
              <p id="stats-setting-help">{t('common:pulse.help')}</p>
              <button
                type="button"
                className="content-prefs__row"
                role="switch"
                aria-checked={experimental}
                aria-describedby="dex-setting-help"
                onClick={() => setChoice(!experimental)}
              >
                <span>{t('dex:lab.enable')}</span>
                <span className="content-prefs__switch" aria-hidden="true" />
              </button>
              <p id="dex-setting-help">{t('dex:lab.settingHelp')}</p>
            </details>
          </div>
          <footer>
            <button
              type="button"
              onClick={() => {
                setDraft({ weights: {} });
                setShowTour(!signedIn);
                setChoice(false);
                setStatsChoice(false);
              }}
            >
              <RotateCcw size={15} aria-hidden="true" />
              {t('sortControls.reset')}
            </button>
            <button type="button" onClick={apply}>{t('settings.save')}</button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ContentSettingsDialog;
