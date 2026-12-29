import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle, Check, Copy, RefreshCw, Ticket,
} from 'lucide-react';
import type { InvitationStatus } from '@/atoms/invitationAtoms';
import { useAeSdk } from '../../../../hooks/useAeSdk';
import { Alert, AlertDescription } from '../../../../components/ui/alert';
import { AddressChip } from '../../../../components/AddressChip';
import { Decimal } from '../../../../libs/decimal';
import LivePriceFormatter from '../../../shared/components/LivePriceFormatter';
import { useInvitations } from '../../hooks/useInvitations';

const InvitationList = () => {
  const { t } = useTranslation('trending');
  const { activeAccount } = useAeSdk();
  const {
    invitations, triggerRefresh, refreshing, listUnavailable,
    loading,
    revokeInvitation,
    prepareInviteLink,
  } = useInvitations();

  // Several revokes can wait in the wallet at once; each keeps its own invite locked.
  const [revokingInvitees, setRevokingInvitees] = useState<ReadonlySet<string>>(() => new Set());
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [copiedInvitee, setCopiedInvitee] = useState<string | null>(null);

  useEffect(() => { setRevokeError(null); }, [activeAccount]);

  const handleCopyLink = async (invitee: string, secretKey: string) => {
    try {
      await navigator.clipboard.writeText(prepareInviteLink(secretKey));
      setCopiedInvitee(invitee);
      setTimeout(() => setCopiedInvitee(null), 2000);
    } catch (err) {
      console.error('Failed to copy link:', err);
    }
  };

  const handleRevokeInvitation = async (invitation: InvitationStatus) => {
    setRevokeError(null);
    setRevokingInvitees((prev) => new Set(prev).add(invitation.invitee));
    try {
      await revokeInvitation(invitation);
    } catch (error: any) {
      console.error('Failed to revoke invitation:', error);
      setRevokeError(error?.message?.includes('ALREADY_REDEEMED')
        ? t('invitations.collect.alreadyClaimed')
        : t('invitations.collect.failedToRevoke', { message: error?.message }));
    } finally {
      setRevokingInvitees((prev) => {
        const next = new Set(prev);
        next.delete(invitation.invitee);
        return next;
      });
    }
  };

  if (!activeAccount) return null;
  const statusLabel = {
    claimed: t('invitations.claimed'),
    created: t('invitations.awaitingClaim'),
    revoked: t('invitations.revoked'),
  };
  return (
    <section className="reward-box reward-list">
      <header>
        <h2>
          <Ticket size={22} />
          {t('invitations.yourInvitations')}
        </h2>
        <button type="button" className="reward-link" onClick={triggerRefresh} disabled={refreshing}>
          <RefreshCw size={16} />
          {t('inviteGuide.refresh')}
        </button>
      </header>
      {revokeError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{revokeError}</AlertDescription>
        </Alert>
      )}
      {loading && <p role="status">{t('invitations.loadingInvitations')}</p>}
      {listUnavailable && <p className="reward-error" role="alert">{t('inviteGuide.listUnavailable')}</p>}
      {!loading && !listUnavailable && invitations.length === 0 && <p>{t('invitations.noInvitationsYet')}</p>}
      {!loading && !listUnavailable && invitations.length > 0 && (
        <ol>
          {invitations.map((invitation, index) => {
            const {
              invitee, claimedBy, secretKey, status,
            } = invitation;
            const revoking = revokingInvitees.has(invitee);
            const copied = copiedInvitee === invitee;
            return (
              <li key={invitee}>
                <span className={`invite-status is-${status}`}>
                  <bdi>
                    #
                    {invitations.length - index}
                  </bdi>
                  <strong>{statusLabel[status]}</strong>
                </span>
                <div>
                  {claimedBy && <AddressChip address={claimedBy} linkToProfile />}
                  <small>
                    {t('invitations.createdOn')}
                    {' '}
                    {invitation.date}
                  </small>
                  {invitation.claimedAt && (
                  <small>
                    {t('invitations.claimedOn')}
                    {' '}
                    {invitation.claimedAt}
                  </small>
                  )}
                  {invitation.revokedAt && (
                  <small>
                    {t('invitations.revokedOn')}
                    {' '}
                    {invitation.revokedAt}
                  </small>
                  )}
                </div>
                <LivePriceFormatter aePrice={Decimal.from(invitation.amount)} watchPrice={false} />
                {status === 'created' && (
                  <div className="reward-actions">
                    {secretKey && (
                      <button
                        type="button"
                        className="reward-link"
                        onClick={() => handleCopyLink(invitee, secretKey)}
                        title={t('social:clickToCopyLink')}
                      >
                        {copied ? <Check size={16} /> : <Copy size={16} />}
                        {t(copied ? 'common:buttons.copied' : 'common:buttons.copy')}
                      </button>
                    )}
                    <button type="button" className="reward-revoke" onClick={() => handleRevokeInvitation(invitation)} disabled={revoking}>
                      {t(revoking ? 'invitations.revoking' : 'invitations.revoke')}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
};

export default InvitationList;
