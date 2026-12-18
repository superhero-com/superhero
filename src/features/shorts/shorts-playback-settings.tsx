import { useEffect, useRef, useState } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  ArrowLeft, Check, ChevronRight, Info, Settings,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { qualityModes, type QualityChoice, type ShortsQuality } from './shorts-quality';

export const ShortsPlaybackSettings = ({
  active, quality, selection, choices = [], currentQuality, onQuality, onResolution, onDetails,
}: {
  active: boolean;
  quality: ShortsQuality;
  selection?: string;
  choices?: QualityChoice[];
  currentQuality?: string;
  onQuality: (quality: ShortsQuality) => void;
  onResolution: (key: string) => void;
  onDetails: () => void;
}) => {
  const { t, i18n } = useTranslation('shorts');
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  useEffect(() => { if (!active) setOpen(false); }, [active]);
  useEffect(() => { if (open) menu.current?.focus(); }, [advanced, open]);
  const selectedResolution = choices.find((choice) => choice.key === selection);
  const changeOpen = (value: boolean) => { setOpen(value); if (value) setAdvanced(false); };
  return (
    <Menu.Root dir={i18n.dir()} open={open && active} onOpenChange={changeOpen} modal={false}>
      <Menu.Trigger asChild>
        <button type="button" className="sv-round" aria-label={t('settings.title')} title={t('settings.title')}>
          <Settings size={21} aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Menu.Content
        ref={menu}
        className="sv-settings-menu"
        align="end"
        sideOffset={8}
        collisionPadding={14}
        aria-labelledby={undefined}
        aria-label={t(advanced ? 'settings.videoResolution' : 'settings.title')}
        onCloseAutoFocus={(event) => { if (!active) event.preventDefault(); }}
      >
        {advanced ? (
          <>
            <Menu.Item className="sv-settings-back" onSelect={(event) => { event.preventDefault(); setAdvanced(false); }}>
              <ArrowLeft size={17} aria-hidden="true" />
              {t('settings.quality')}
            </Menu.Item>
            <Menu.Label className="sv-settings-heading">{t('settings.resolutionForVideo')}</Menu.Label>
            <Menu.RadioGroup value={selection || quality} aria-label={t('settings.videoResolution')}>
              <Menu.RadioItem value="auto" className="sv-settings-option" onSelect={() => onQuality('auto')}>
                <span>{t('settings.modes.auto')}</span>
                <Menu.ItemIndicator><Check size={17} aria-hidden="true" /></Menu.ItemIndicator>
              </Menu.RadioItem>
              {[...choices].sort((a, b) => b.size - a.size).map((choice) => (
                <Menu.RadioItem key={choice.key} value={choice.key} className="sv-settings-option" onSelect={() => onResolution(choice.key)}>
                  <bdi dir="ltr">{choice.label}</bdi>
                  <Menu.ItemIndicator><Check size={17} aria-hidden="true" /></Menu.ItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </>
        ) : (
          <>
            <Menu.Label className="sv-settings-heading">{t('settings.playbackQuality')}</Menu.Label>
            <Menu.RadioGroup value={selection || quality} aria-label={t('settings.playbackQuality')}>
              {qualityModes.map((mode) => (
                <Menu.RadioItem key={mode} value={mode} className="sv-settings-option" onSelect={() => onQuality(mode)}>
                  <span>
                    <strong>{t(`settings.modes.${mode}`)}</strong>
                    <small>{t(`settings.descriptions.${mode}`)}</small>
                  </span>
                  <Menu.ItemIndicator><Check size={17} aria-hidden="true" /></Menu.ItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {!!choices.length && (
              <Menu.Item className="sv-settings-option" onSelect={(event) => { event.preventDefault(); setAdvanced(true); }}>
                <span>
                  <strong>{t('settings.resolution')}</strong>
                  {selectedResolution && <small><bdi dir="ltr">{selectedResolution.label}</bdi></small>}
                </span>
                <ChevronRight size={17} aria-hidden="true" />
              </Menu.Item>
            )}
            {currentQuality && <p className="sv-settings-current">{t('settings.playingAt', { quality: currentQuality })}</p>}
            <Menu.Separator className="sv-settings-divider" />
            <Menu.Item className="sv-settings-option" onSelect={onDetails}>
              <span>{t('player.detailsAndReport')}</span>
              <Info size={17} aria-hidden="true" />
            </Menu.Item>
          </>
        )}
      </Menu.Content>
    </Menu.Root>
  );
};
