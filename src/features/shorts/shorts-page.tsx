import { useEffect } from 'react';
import { useAtomValue } from 'jotai';
import { contentSettingsOpenAtom } from '@/hooks/useContentSettings';
import { useTranslation } from 'react-i18next';
import { useModal } from '@/hooks/useModal';
import { activateRouteCopy } from '@/i18n';
import { ShortsStudio } from './shorts-studio';
import { useShorts } from './use-shorts';
import { ShortsComments } from './shorts-comments';
import { ShortsDialog } from './shorts-dialog';
import { ShortsLikeDialog } from './shorts-like-dialog';
import { ShortsViewer } from './shorts-viewer';
import { ShortsWalletRecovery } from './shorts-wallet-recovery';
import { shortsUnit } from './shorts-pricing';
import './shorts.css';
import './shorts-viewer.css';

export const ShortsPage = () => {
  const { t } = useTranslation('shorts');
  const s = useShorts();
  const { openedModals } = useModal();
  const settingsOpen = useAtomValue(contentSettingsOpenAtom);
  useEffect(() => activateRouteCopy('shorts'), []);
  const { walletRecovery } = s;
  const pending = walletRecovery.action;
  const unsent = pending && (!pending.tx || pending.submission === 'prepared');
  const retryLike = pending?.submission === 'attempted' && pending.sponsorship && pending.rawInner
    && walletRecovery.observation?.status === 'unknown'
    && !walletRecovery.observation.sponsorshipStatus;
  return (
    <div className={`shorts-app ${s.tab === 'feed' ? 'shorts-watching' : 'shorts-studio-page'}`}>
      <ShortsWalletRecovery
        recovery={s.walletRecovery}
        message={s.messageText}
        messageTone={s.messageTone}
        scope={s.notificationScope}
      />
      {s.tab === 'feed' ? (
        <ShortsViewer
          feed={s.feed}
          pricing={s.paymentRelease}
          tipping={s.config?.tipping && s.tipRelease
            ? { network: s.tipRelease.network, contract: s.tipRelease.contract }
            : undefined}
          topics={s.config?.topics || []}
          topic={s.topic}
          onTopic={s.setTopic}
          onLike={s.startLike}
          onComments={s.config?.release?.schemaVersion === 2 ? s.setCommentShort : undefined}
          onReport={s.report}
          personal={s.personal}
          social={s.social}
          onConnect={s.connectWallet}
          onPlayback={s.playback}
          measurementSession={s.measurementSession}
          onStudio={() => s.setTab('studio')}
          onUpload={() => s.setTab('publish')}
          loadError={s.feedError}
          onRetry={s.retryFeed}
          busy={s.busy}
          suspended={!!s.like || !!s.commentShort || walletRecovery.blocked || s.busy
            || settingsOpen || openedModals.length > 0}
          ready={s.feedReady}
          shared={s.shared}
          pagination={s.config?.catalogPaging && !s.shared ? {
            ...s.feedWindow, more: s.loadMoreFeed, restart: s.restartFeed, focus: s.focusFeed,
          } : undefined}
        />
      ) : <ShortsStudio s={s} />}
      {s.commentShort && s.config?.policy && (
      <ShortsComments
        key={s.commentShort.id}
        id={s.commentShort.id}
        creator={s.commentShort.creator}
        actor={s.actor}
        policy={s.config.policy}
        busy={s.busy}
        walletPending={s.walletPending}
        revision={s.commentRevision}
        publishedComment={s.publishedComment}
        onClose={() => s.setCommentShort(undefined)}
        onConnect={s.connectForComments}
        onAdd={s.addComment}
      />
      )}
      {s.claimReview && s.dashboard && s.config?.likeMode !== 'free' && (
        <ShortsDialog label={t('claim.label')} busy={s.busy} suspended={s.walletPending} onClose={() => s.setClaimReview(false)}>
          <section className="sh-modal">
            <h2>{t('claim.title')}</h2>
            <p>{t('claim.available', { amount: s.dashboard.account.available, unit: shortsUnit(s.paymentRelease?.network) })}</p>
            <p>{t('claim.destination')}</p>
            <code className="sh-address">{s.actor}</code>
            <p>{t('claim.note')}</p>
            <button type="button" disabled={s.busy} onClick={() => s.setClaimReview(false)}>{t('common.cancel')}</button>
            <button type="button" className="primary" disabled={s.busy || Number(s.dashboard.account.available) <= 0} onClick={s.claim}>{t('claim.confirm')}</button>
          </section>
        </ShortsDialog>
      )}
      {s.like && (
        <ShortsLikeDialog
          key={s.like.id}
          title={s.like.title}
          phase={s.likePhase}
          onClose={() => s.setLike(undefined)}
        />
      )}
      {walletRecovery.blocked && (
        <ShortsDialog label={t('wallet.previousTitle')} busy={false} onClose={walletRecovery.dismissBlocked}>
          <section className="sh-modal">
            <h2>{t('wallet.previousTitle')}</h2>
            <p>{t(unsent ? 'wallet.previousUnsent' : 'wallet.previousPending')}</p>
            {unsent && <button type="button" onClick={walletRecovery.release}>{t('wallet.cancelUnsent')}</button>}
            {retryLike && <button type="button" onClick={walletRecovery.retrySponsorship}>{t('wallet.resendLike')}</button>}
            <button type="button" onClick={walletRecovery.dismissBlocked}>{t('common.close')}</button>
          </section>
        </ShortsDialog>
      )}
    </div>
  );
};
