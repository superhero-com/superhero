import BigNumber from 'bignumber.js';
import { AlertCircle, Link2, LockKeyhole } from 'lucide-react';
import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccount } from '../../../../hooks/useAccount';
import { useAeSdk } from '../../../../hooks/useAeSdk';
import { Decimal } from '../../../../libs/decimal';
import { INVITE_REDEMPTION_FEE_COVER, useInvitations } from '../../hooks/useInvitations';
import WalletConnectBtn from '../../../../components/WalletConnectBtn';
import CopyText from '../../../../components/ui/CopyText';
import Spinner from '../../../../components/Spinner';
import { Alert, AlertDescription } from '../../../../components/ui/alert';
import { Checkbox } from '../../../../components/ui/checkbox';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '../../../../components/ui/dialog';
import { Input } from '../../../../components/ui/input';
import { Label } from '../../../../components/ui/label';

const INVITE_FEE_AE = Decimal.fromBigNumberString(INVITE_REDEMPTION_FEE_COVER.toString());

interface InviteAndEarnCardProps {
  className?: string;
}

const InviteAndEarnCard = ({
  className,
}: InviteAndEarnCardProps) => {
  const { t } = useTranslation('forms');
  const { t: guide } = useTranslation('trending', { keyPrefix: 'inviteGuide' });
  const { activeAccount } = useAeSdk();
  const { balanceAettos } = useAccount();
  const { generateInviteKeys, prepareInviteLink } = useInvitations();

  // Form state
  const [amount, setAmount] = useState<string>('');
  const [quantity, setQuantity] = useState('1');
  const invitesNumber = Number(quantity);
  const validCount = Number.isInteger(invitesNumber) && invitesNumber > 0 && invitesNumber <= 100;
  const [generatingInviteLink, setGeneratingInviteLink] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Dialog state
  const [copyInviteLinkDialog, setCopyInviteLinkDialog] = useState(false);
  const [owner, setOwner] = useState<string>();
  const [invitationLinks, setInvitationLinks] = useState<string[]>([]);
  const [linkHasBeenCopied, setLinkHasBeenCopied] = useState(false);
  const [closeBlockedPulse, setCloseBlockedPulse] = useState(false);

  // Refs
  const amountInputRef = useRef<HTMLInputElement>(null);
  const invitesInputRef = useRef<HTMLInputElement>(null);

  // Each invite takes its amount and the fee cover for redeeming it. The network fee is left to
  // the wallet, and so is the whole check until the balance loads.
  // Keep the preview and wallet request identical even beyond JS number precision.
  const input = new BigNumber(amount || '0');
  const invalidAmount = !input.isFinite() || input.isNegative()
    || (input.decimalPlaces() ?? 0) > 18 || !Number.isFinite(Number(amount));
  const amountAe = invalidAmount ? Decimal.ZERO : Decimal.from(input.toFixed());
  const requiredAe = validCount && amountAe.gt(Decimal.ZERO)
    ? amountAe.add(INVITE_FEE_AE).mul(invitesNumber)
    : null;
  const notEnoughBalance = !!requiredAe && !!balanceAettos && /^\d+$/.test(balanceAettos)
    && requiredAe.gt(Decimal.fromBigNumberString(balanceAettos));

  const generateInviteLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (notEnoughBalance || !activeAccount || generatingInviteLink) return;
    setErrorMessage(null);
    setGeneratingInviteLink(true);

    try {
      if (!amountAe.gt(Decimal.ZERO)) {
        amountInputRef.current?.focus();
        throw new Error(t('pleaseEnterAmount'));
      }

      if (!validCount) {
        invitesInputRef.current?.focus();
        throw new Error(guide('batch'));
      }

      const gift = amountAe.toStringWithoutPrecision();
      const secretKeys = await generateInviteKeys(gift, invitesNumber);

      // Generate invitation links
      const links = secretKeys.map((secretKey) => prepareInviteLink(secretKey));
      setOwner(activeAccount);
      setInvitationLinks(links);

      // Reset form and show dialog
      setAmount('');
      setCopyInviteLinkDialog(true);
    } catch (error: any) {
      console.error('generateInviteLink error:', error);
      setErrorMessage(error?.message || t('failedToCreateInvitation'));
    } finally {
      setGeneratingInviteLink(false);
    }
  };

  const closeCopyInviteLinkDialog = () => {
    setCopyInviteLinkDialog(false);
    setInvitationLinks([]);
    setLinkHasBeenCopied(false);
  };

  const pulseCloseBlocked = useCallback(() => {
    setCloseBlockedPulse(false);
    requestAnimationFrame(() => setCloseBlockedPulse(true));
    window.setTimeout(() => setCloseBlockedPulse(false), 500);
  }, []);

  const handleCopyDialogOpenChange = useCallback((open: boolean) => {
    if (!open && !linkHasBeenCopied) {
      pulseCloseBlocked();
      return;
    }
    if (!open) {
      closeCopyInviteLinkDialog();
      return;
    }
    setCopyInviteLinkDialog(true);
  }, [linkHasBeenCopied, pulseCloseBlocked]);

  return (
    <section className={`reward-box reward-form ${className || ''}`} id="invite-form">
      <div>
        <h2>
          <Link2 size={22} />
          {guide('create')}
        </h2>
        <p>{guide('gift')}</p>
        <p className="reward-note">
          <LockKeyhole size={16} />
          {guide('private')}
        </p>
      </div>
      <form onSubmit={generateInviteLink}>
        <div className="reward-fields">
          <div>
            <Label htmlFor="amount">{t('inviteAndEarn.amountPerInvite', { ns: 'trending' })}</Label>
            <Input
              id="amount"
              ref={amountInputRef}
              type="number"
              min="0"
              step="any"
              placeholder="0.00"
              inputMode="decimal"
              value={amount}
              disabled={generatingInviteLink}
              onChange={(e) => { setAmount(e.target.value); setErrorMessage(null); }}
            />
          </div>
          <div>
            <Label htmlFor="invites">{t('numberOfInvites')}</Label>
            <Input
              id="invites"
              ref={invitesInputRef}
              type="number"
              min="1"
              max="100"
              step="1"
              inputMode="numeric"
              value={quantity}
              disabled={generatingInviteLink}
              onChange={(e) => { setQuantity(e.target.value); setErrorMessage(null); }}
            />
          </div>
        </div>
        {invalidAmount && <p className="reward-error">{t('common:launch.invalid')}</p>}
        {!validCount && <p className="reward-error">{guide('batch')}</p>}
        <div className="reward-cost" aria-live="polite">
          <span>{guide('total')}</span>
          <strong><bdi dir="ltr">{requiredAe ? `${requiredAe.toStringWithoutPrecision()} AE` : '—'}</bdi></strong>
        </div>
        <p>{guide('fee', { amount: INVITE_FEE_AE.toString() })}</p>
        {(errorMessage || notEnoughBalance) && (
          <p role="alert" className="reward-error">
            {errorMessage || t('notEnoughBalance', { amount: requiredAe?.toStringWithoutPrecision() })}
          </p>
        )}
        {activeAccount ? (
          <button type="submit" disabled={generatingInviteLink || notEnoughBalance || !validCount || invalidAmount} className="reward-action">
            {generatingInviteLink ? <Spinner className="w-4 h-4" /> : <Link2 size={17} />}
            {t(generatingInviteLink ? 'buttons.creatingInvites' : 'buttons.generateInviteLinks', { ns: 'common' })}
          </button>
        ) : <WalletConnectBtn />}
      </form>

      <Dialog
        open={copyInviteLinkDialog && owner === activeAccount}
        onOpenChange={handleCopyDialogOpenChange}
      >
        <DialogContent
          className="reward-copy max-w-lg max-h-[90dvh] overflow-y-auto"
          hideClose={!linkHasBeenCopied}
          onEscapeKeyDown={(e) => {
            if (!linkHasBeenCopied) {
              e.preventDefault();
              pulseCloseBlocked();
            }
          }}
          onInteractOutside={(e) => {
            if (!linkHasBeenCopied) {
              e.preventDefault();
              pulseCloseBlocked();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-center text-xl font-bold">
              {t('copyInviteLinks')}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-6">
            <p className="text-center text-muted-foreground">
              {guide('private')}
            </p>

            <div className="space-y-3 max-h-60 overflow-y-auto">
              {invitationLinks.map((link) => (
                <CopyText
                  key={link}
                  value={link}
                  bordered
                  className="w-full"
                />
              ))}
            </div>

            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                {t('saveLinksBeforeClosing')}
              </AlertDescription>
            </Alert>

            <div
              className={`flex items-center space-x-2 rounded-lg p-2 transition-colors ${
                closeBlockedPulse && !linkHasBeenCopied
                  ? 'animate-shake bg-red-500/10 border border-red-500/30'
                  : ''
              }`}
            >
              <Checkbox
                id="copied"
                checked={linkHasBeenCopied}
                onCheckedChange={(checked) => setLinkHasBeenCopied(!!checked)}
              />
              <Label htmlFor="copied" className="text-sm">
                {t('iHaveCopiedInvitationLinks')}
              </Label>
            </div>

            {!linkHasBeenCopied && (
              <div className="text-center text-xs text-white/60">
                {t('inviteAndEarn.confirmCopiedHint', { ns: 'trending' })}
              </div>
            )}

            <button
              type="button"
              className="reward-action w-full"
              disabled={!linkHasBeenCopied}
              onClick={closeCopyInviteLinkDialog}
            >
              {t('buttons.close', { ns: 'common' })}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
};

export default InviteAndEarnCard;
