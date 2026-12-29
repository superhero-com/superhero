import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toAe } from '@aeternity/aepp-sdk';
import { Link } from 'react-router-dom';
import {
  Dialog, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { openXComposeIntent } from '@/utils/openXLink';
import { ApprovePost } from './ApprovePost';
import { explainSchedule } from './explain-schedule';
import { StoredImages } from './ItemForm';
import { headingOf, PhaseLabel } from './ItemState';
import { markX, xText } from './publish';
import {
  CalendarStorageError, deleteItem, getImages, goesOutAlone,
} from './store';
import { isLate, isWaiting, phaseOf } from './time';
import type { CalendarItem, StoredImage } from './types';
import { canGoOutAlone, useAutomatic, useSchedulingConfig } from './useAutomatic';
import { useMomentLabel } from './useMomentLabel';
import type { PublishStep } from './usePublish';

/** One item: what it is, where it goes, and what can be done with it now. */
export const ItemDialog = ({
  item, now, step, failure, busy, onPublish, onEdit, onClose,
}: {
  item: CalendarItem;
  now: number;
  step?: PublishStep;
  failure?: string;
  /** Another item is being published from this page. */
  busy: boolean;
  onPublish: () => void;
  onEdit: () => void;
  onClose: () => void;
}) => {
  const { t } = useTranslation('calendar');
  const label = useMomentLabel();
  const [images, setImages] = useState<StoredImage[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const phase = phaseOf(item, now);
  const { content, channels } = item;
  const kindOf = content.kind;
  useEffect(() => {
    if (kindOf === 'post' && item.imageCount) getImages(item.id).then(setImages, () => {});
  }, [item.id, item.imageCount, kindOf]);
  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try { await action(); } catch (cause) {
      setError(t(`storage_${cause instanceof CalendarStorageError ? cause.code : 'unavailable'}`));
    }
  };
  // X opens in the same tap: a browser blocks a window that opens later.
  const openX = () => { openXComposeIntent(xText(item)); run(() => markX(item.id, 'opened')); };
  const remove = () => run(async () => { if (await deleteItem(item.id)) onClose(); });
  const waiting = isWaiting(phase) && !step;
  const xTurn = channels.x && (item.status === 'published' || (!channels.superhero && isWaiting(phase)) || phase === 'opened');
  const heading = headingOf(content) || t('imagePost');
  const config = useSchedulingConfig();
  const automatic = useAutomatic(item.owner);
  const [approving, setApproving] = useState(false);
  const paid = item.status === 'scheduled' && goesOutAlone(item);
  // Its server publishes it from here on, unless it is told in time not to.
  const canCancel = paid && phase !== 'sending' && !automatic.step;
  const cancelPost = async () => {
    setError('');
    try {
      await automatic.cancel(item);
      onClose();
    } catch (cause) {
      setError(explainSchedule(t, cause));
    }
  };
  if (approving && config) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="cal-dialog">
          <ApprovePost item={item} config={config} onClose={() => setApproving(false)} />
        </DialogContent>
      </Dialog>
    );
  }
  let removal = t(item.status === 'published' ? 'deletePublished' : 'deleteTitle');
  const paidAmount = toAe(item.auto?.amount ?? 0);
  if (paid) removal = t('autoCancelTitle', { amount: paidAmount });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="cal-dialog">
        <div className="cal-item-head">
          <span>{t(`kind_${kindOf}`)}</span>
          <PhaseLabel phase={phase} late={isLate(item, now)} />
        </div>
        <DialogTitle dir="auto">{heading}</DialogTitle>
        <DialogDescription>
          {label(item.at)}
          {' · '}
          {[channels.superhero && 'Superhero', channels.x && 'X'].filter(Boolean).join(' + ')}
        </DialogDescription>
        {content.kind === 'post' && content.text.trim() !== heading && content.text.trim() && <p className="cal-body" dir="auto">{content.text}</p>}
        {content.kind === 'article' && <p className="cal-body cal-body--short" dir="auto">{content.body}</p>}
        <StoredImages images={images} />
        {phase === 'missed' && <p>{t('missedText')}</p>}
        {phase === 'review' && <p>{t('reviewText')}</p>}
        {phase === 'sending' && !step && <p role="status">{t('confirming')}</p>}
        {phase === 'paying' && <p role="status">{t(item.auto?.state === 'approving' ? 'autoPaying_approving' : 'autoPaying_sent')}</p>}
        {phase === 'automatic' && <p>{t(item.at > now ? 'autoWaits' : 'autoTrying')}</p>}
        {item.status === 'scheduled' && !paid && ['missed', 'failed', 'payment_failed'].includes(item.auto?.state ?? '') && (
          <p className="cal-error" role="alert">{t(`autoEnded_${item.auto!.state as 'missed'}`, { amount: paidAmount })}</p>
        )}
        {automatic.step && <p role="status">{t(`autoStep_${automatic.step}`)}</p>}
        {step && <p role="status">{t(`step_${step}`)}</p>}
        {item.failure && !step && <p className="cal-error" role="alert">{t(`failure_${item.failure}`)}</p>}
        {(failure || error) && <p className="cal-error" role="alert">{failure || error}</p>}
        {xTurn && item.x === 'opened' && <p>{t('xOpened')}</p>}
        {xTurn && item.x === 'posted' && <p>{t('xPosted')}</p>}
        {confirming ? (
          <div className="cal-confirm" role="group" aria-label={removal}>
            <p>{removal}</p>
            <div className="cal-actions">
              <button type="button" className="cal-button cal-button--danger" disabled={!!automatic.step} onClick={paid ? cancelPost : remove}>{t(paid ? 'autoCancel' : 'delete')}</button>
              {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
              <button type="button" className="cal-button" autoFocus onClick={() => setConfirming(false)}>{t('keep')}</button>
            </div>
          </div>
        ) : (
          <div className="cal-actions">
            {!step && canGoOutAlone(item, config, now) && (
              <button type="button" className="cal-button cal-button--main" disabled={busy} onClick={() => setApproving(true)}>{t('autoApprove')}</button>
            )}
            {phase === 'automatic' && item.at > now && !automatic.step && (
              <button type="button" className="cal-button" onClick={onEdit}>{t('edit')}</button>
            )}
            {canCancel && <button type="button" className="cal-button" onClick={() => setConfirming(true)}>{t('autoCancel')}</button>}
            {channels.superhero && waiting && (
              <button type="button" className={`cal-button ${canGoOutAlone(item, config, now) ? '' : 'cal-button--main'}`} disabled={busy} onClick={onPublish}>{t(phase === 'scheduled' ? 'publishNow' : 'publish')}</button>
            )}
            {phase === 'review' && !step && (
              <button type="button" className="cal-button cal-button--main" disabled={busy} onClick={onPublish}>{t('checkAgain')}</button>
            )}
            {xTurn && item.x === 'opened' && (
              <button type="button" className="cal-button cal-button--main" onClick={() => run(() => markX(item.id, 'posted'))}>{t('markPosted')}</button>
            )}
            {xTurn && item.x !== 'posted' && (
              <button type="button" className={`cal-button ${item.x ? '' : 'cal-button--main'}`} onClick={openX}>{t(item.x ? 'openXAgain' : 'openX')}</button>
            )}
            {item.path && item.status === 'published' && <Link className="cal-button" to={item.path}>{t('view')}</Link>}
            {waiting && <button type="button" className="cal-button" onClick={onEdit}>{t(kindOf === 'reel' ? 'changeTime' : 'edit')}</button>}
            {kindOf === 'reel' && item.status !== 'published' && content.kind === 'reel' && <Link className="cal-button" to={`/shorts/studio/video/${content.shortId}`}>{t('openStudio')}</Link>}
            {phase !== 'sending' && !paid && !step && <button type="button" className="cal-button" onClick={() => setConfirming(true)}>{t('delete')}</button>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
