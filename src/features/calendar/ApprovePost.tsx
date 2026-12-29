import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toAe } from '@aeternity/aepp-sdk';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { explainSchedule } from './explain-schedule';
import type { SchedulingConfig } from './schedule-api';
import { getItem, goesOutAlone } from './store';
import type { CalendarItem } from './types';
import { useAutomatic, type Offer } from './useAutomatic';
import { useCalendarItem } from './useCalendar';
import { useMomentLabel } from './useMomentLabel';

/**
 * Asks to sign and pay for one post, so that it goes out by itself. Shown inside a dialog. It says
 * "scheduled" only once the server has seen the payment on the chain.
 */
export const ApprovePost = ({
  item: initial, config, onClose,
}: {
  item: CalendarItem; config: SchedulingConfig; onClose: () => void;
}) => {
  const { t } = useTranslation('calendar');
  const label = useMomentLabel();
  const item = useCalendarItem(initial);
  const { step, prepare, approve } = useAutomatic(item.owner);
  const [offer, setOffer] = useState<Offer>();
  const [error, setError] = useState('');
  const uploaded = useRef<string[] | undefined>(undefined);
  const busy = useRef(false);

  const run = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      await action();
    } catch (cause) {
      // Signed and paid for: the state of the item says how that goes on.
      const current = await getItem(item.id).catch(() => undefined);
      if (!current || !goesOutAlone(current)) {
        setOffer(undefined);
        setError(explainSchedule(t, cause));
      }
    } finally {
      busy.current = false;
    }
  };
  const ask = () => run(async () => {
    const next = await prepare(item, config, uploaded.current);
    uploaded.current = next.quote.media;
    setOffer(next);
  });
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => { askRef.current(); }, []);

  if (goesOutAlone(item)) {
    const confirmed = item.auto?.state === 'scheduled' || item.auto?.state === 'publishing';
    return (
      <>
        <DialogTitle>{t(confirmed ? 'autoDoneTitle' : 'autoPayingTitle')}</DialogTitle>
        <DialogDescription role="status">
          {t(confirmed ? 'autoDoneText' : `autoPaying_${item.auto?.state === 'approving' ? 'approving' : 'sent'}`, { time: label(item.at) })}
        </DialogDescription>
        <div className="cal-actions">
          <button type="button" className="cal-button cal-button--main" disabled={!!step} onClick={onClose}>{t('done')}</button>
        </div>
      </>
    );
  }
  return (
    <>
      <DialogTitle>{t('autoTitle')}</DialogTitle>
      <DialogDescription>{t('autoText', { time: label(item.at) })}</DialogDescription>
      {offer && (
        <>
          <dl className="cal-fee">
            <div>
              <dt>{t('autoFee')}</dt>
              <dd><bdi>{`${toAe(offer.quote.amount)} AE`}</bdi></dd>
            </div>
            <div>
              <dt>{t('autoPaymentFee')}</dt>
              <dd><bdi>{`≈ ${toAe(offer.fee)} AE`}</bdi></dd>
            </div>
          </dl>
          <p>{t('autoSignature')}</p>
          <p>{t(offer.twoSteps ? 'autoTwice' : 'autoOnce')}</p>
        </>
      )}
      {step && <p role="status">{t(`autoStep_${step}`)}</p>}
      {error && <p className="cal-error" role="alert">{error}</p>}
      <div className="cal-actions">
        {offer ? (
          <button type="button" className="cal-button cal-button--main" disabled={!!step} onClick={() => run(() => approve(item, offer))}>{t('autoApprove')}</button>
        ) : error && <button type="button" className="cal-button cal-button--main" disabled={!!step} onClick={ask}>{t('retry')}</button>}
        <button type="button" className="cal-button" disabled={step === 'saving'} onClick={onClose}>{t('autoLater')}</button>
      </div>
      <p className="cal-hint">{t('autoLaterHint')}</p>
    </>
  );
};
