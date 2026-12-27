import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useSetAtom } from 'jotai';
import { CircleCheck } from 'lucide-react';
import {
  type ChainNameClaimStatusResponse,
  type ChainNameSponsorshipResponse,
  SuperheroApi,
} from '@/api/backend';
import { chainNamesAtom } from '@/atoms/walletAtoms';
import { useClaimChainName } from '@/hooks/useClaimChainName';
import { useApplyPendingChainName } from '@/hooks/usePreferredChainName';
import { normalizeChainNameLabel } from '@/utils/chainNames';
import {
  getChainNameClaimValidationError,
  resolveClaimErrorMessage,
  resolveClaimNotificationStep,
} from '@/utils/claimChainName';
import {
  TxPayloadType,
  useTransactionNotification,
} from '@/features/transaction-notification';
import { track } from '@/lib/journey';
import Spinner from '@/components/Spinner';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import './ChainNameStep.scss';

type Props = {
  address: string;
  onDone: () => void;
  onRecheck: () => void;
  /** Debounce before the availability / price lookups run. */
  checkDelayMs?: number;
};

type Availability = 'idle' | 'checking' | 'available' | 'taken' | 'error';
type Phase = 'form' | 'signing' | 'processing' | 'done';

// Signing in never requires spending AE. Paid registration remains in the profile editor.
const ChainNameStep = ({
  address, onDone, onRecheck, checkDelayMs = 500,
}: Props) => {
  const { t } = useTranslation('common');
  const {
    canClaim,
    checkNameAvailability,
    claimSponsoredChainName,
  } = useClaimChainName(address);
  const {
    notifySubmitted, notifyPending, notifyConfirmed, notifyError,
  } = useTransactionNotification();
  const setChainNames = useSetAtom(chainNamesAtom);
  const applyPendingChainName = useApplyPendingChainName();

  const [value, setValue] = useState('');
  const [availability, setAvailability] = useState<Availability>('idle');
  const [checkedLabel, setCheckedLabel] = useState('');
  const [sponsorship, setSponsorship] = useState<ChainNameSponsorshipResponse | null>(null);
  const [phase, setPhase] = useState<Phase>('form');
  const [retry, setRetry] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [claimedName, setClaimedName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [freeOffer, setFreeOffer] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Lead with "free" only when the sponsor can actually pay for a new name.
  useEffect(() => {
    let cancelled = false;
    // 13 characters is the most expensive eligible length. The typed name is
    // always checked separately, including when the initial probe fails.
    SuperheroApi.checkChainNameSponsorship('a'.repeat(13))
      .then((offer) => { if (!cancelled) setFreeOffer(offer?.sponsorable === true); })
      .catch(() => { if (!cancelled) setFreeOffer(false); });
    return () => { cancelled = true; };
  }, []);

  const label = useMemo(() => normalizeChainNameLabel(value), [value]);
  const validationError = getChainNameClaimValidationError(label, t);
  const fullName = `${label}.chain` as `${string}.chain`;

  // Availability and sponsorship for the typed name, debounced, latest wins.
  useEffect(() => {
    if (!label || validationError) {
      setAvailability('idle');
      setCheckedLabel('');
      setSponsorship(null);
      return undefined;
    }
    setAvailability('checking');
    setSponsorship(null);
    let cancelled = false;
    const deadline = window.setTimeout(() => {
      cancelled = true;
      setCheckedLabel(label);
      setAvailability('error');
    }, checkDelayMs + 10000);
    const timeoutId = window.setTimeout(() => {
      Promise.all([
        checkNameAvailability(label).then(
          (isAvailable): Availability => (isAvailable ? 'available' : 'taken'),
          (): Availability => 'error',
        ),
        SuperheroApi.checkChainNameSponsorship(label).catch(() => null),
      ]).then(([nextAvailability, nextSponsorship]) => {
        if (cancelled) return;
        window.clearTimeout(deadline);
        setAvailability(nextAvailability);
        setCheckedLabel(label);
        setSponsorship(nextSponsorship && typeof nextSponsorship.sponsorable === 'boolean'
          ? nextSponsorship
          : null);
      });
    }, checkDelayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(deadline);
      window.clearTimeout(timeoutId);
    };
  }, [checkDelayMs, checkNameAvailability, label, validationError, retry]);

  const isCurrent = checkedLabel === label && !validationError;
  const isAvailable = isCurrent && availability === 'available';
  const isSponsored = isAvailable && sponsorship?.sponsorable === true;
  const canOfferFree = isAvailable ? isSponsored : freeOffer;
  const needsRetry = (isCurrent && availability === 'error') || (isAvailable && !isSponsored);

  const showClaimed = useCallback((name: string) => {
    setChainNames((prev) => ({ ...prev, [address]: name }));
    applyPendingChainName(address, name);
  }, [address, applyPendingChainName, setChainNames]);

  const fail = useCallback((claimError: unknown) => {
    const msg = resolveClaimErrorMessage(claimError, t);
    notifyError(msg);
    if (!mountedRef.current) return;
    setError(msg);
    setPhase('form');
  }, [notifyError, t]);

  const onClaim = async () => {
    if (!isSponsored || phase !== 'form' || submitted) return;
    if (!canClaim) {
      setError(t('messages.connectWalletToClaimChainName'));
      return;
    }
    track('claim_account_open');
    setError(null);
    setPhase('signing');

    notifySubmitted({ type: TxPayloadType.ClaimChainName, name: label, step: 'wallet' });

    const pendingPayload = (status?: ChainNameClaimStatusResponse | null) => ({
      type: TxPayloadType.ClaimChainName,
      name: label,
      step: resolveClaimNotificationStep(status),
    });
    try {
      const finalStatus = await claimSponsoredChainName({
        name: label,
        onSubmitted: (status) => {
          notifyPending(pendingPayload(status));
          if (mountedRef.current) {
            setSubmitted(true);
            setPhase('processing');
          }
        },
        onStatusChange: (status) => notifyPending(pendingPayload(status)),
      });
      const name = String(finalStatus.name || fullName).toLowerCase();
      showClaimed(name);
      notifyConfirmed({ type: TxPayloadType.ClaimChainName, name: label });
      track('claim_account_done');
      if (!mountedRef.current) return;
      setClaimedName(name);
      setPhase('done');
    } catch (claimError) {
      fail(claimError);
    }
  };

  const busy = phase === 'signing';
  const checking = availability === 'checking';
  const claimDisabled = busy || !isSponsored;

  let claimLabel = t('buttons.claimChainName');
  if (busy) claimLabel = t('messages.chainNameClaimLoading');
  else if (checking) claimLabel = t('messages.chainNameClaimChecking');
  else if (isSponsored) claimLabel = t('chainNameStep.claimFree');

  if (phase === 'done' || phase === 'processing') {
    return (
      <div className="ui-page chain-name-step" data-testid="chain-name-step">
        <div className="ui-panel p-5 text-center" role="status">
          {phase === 'done'
            ? <CircleCheck className="chain-name-step__ok mx-auto mb-3 h-8 w-8" aria-hidden="true" />
            : <Spinner className="mx-auto mb-3 h-8 w-8" />}
          <h2 className="ui-page-title !text-xl">
            {phase === 'done'
              ? t('chainNameStep.doneTitle', { name: claimedName })
              : t('chainNameStep.processingTitle', { name: fullName })}
          </h2>
          <p className="ui-page-description mt-2">
            {phase === 'done' ? t('chainNameStep.doneDesc') : t('chainNameStep.processing')}
          </p>
          {phase === 'done' && (
            <button
              type="button"
              className="ui-primary ui-wrap-action mt-5 w-full px-4 font-semibold"
              onClick={() => onDone()}
            >
              {t('chainNameStep.continue')}
            </button>
          )}
        </div>
      </div>
    );
  }

  const inputId = 'onboarding-chain-name';
  const hintId = `${inputId}-hint`;
  const statusId = `${inputId}-status`;
  const tooShort = Boolean(label && /^[a-z0-9-]+$/.test(label) && label.length <= 12);

  let status: React.ReactNode = null;
  if (label && validationError) {
    status = (
      <span className="chain-name-step__warn">
        {tooShort
          ? t('messages.chainNameClaimLengthHint', { length: label.length })
          : validationError}
      </span>
    );
  } else if (availability === 'checking') {
    status = <span>{t('messages.chainNameClaimChecking')}</span>;
  } else if (isCurrent && availability === 'taken') {
    status = <span className="chain-name-step__bad">{t('messages.chainNameClaimNameTaken')}</span>;
  } else if (isCurrent && availability === 'error') {
    status = <span className="chain-name-step__bad">{t('chainNameStep.checkFailed')}</span>;
  } else if (isAvailable && !isSponsored) {
    status = <span className="chain-name-step__warn">{t('chainNameStep.noSponsor')}</span>;
  } else if (isAvailable) {
    status = <span className="chain-name-step__ok font-semibold">{t('labels.available')}</span>;
  }

  return (
    <div className="ui-page chain-name-step" data-testid="chain-name-step">
      <div className="ui-panel p-4 sm:p-5">
        <div className="mb-4 text-center">
          <p className="wa-label">{t('chainNameStep.required')}</p>
          <h2 className="ui-page-title !text-xl">
            {canOfferFree ? t('chainNameStep.titleFree') : t('chainNameStep.title')}
          </h2>
          <p className="ui-page-description mt-1">
            {canOfferFree ? t('chainNameStep.subtitleFree') : t('chainNameStep.subtitle')}
          </p>
        </div>

        <label htmlFor={inputId} className="mb-2 block text-sm font-semibold">
          {t('chainNameStep.inputLabel')}
        </label>
        {/* Names are Latin letters and digits: keep the field and its suffix LTR in Arabic too. */}
        <div className="relative" dir="ltr">
          <Input
            id={inputId}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onClaim();
            }}
            placeholder={t('placeholders.claimChainName')}
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={64}
            disabled={busy || submitted}
            aria-describedby={`${hintId} ${statusId}`}
            aria-invalid={Boolean(label && (validationError || (isCurrent && availability === 'taken')))}
            className="chain-name-step__input h-11 pr-20 font-mono text-base"
          />
          <span className="chain-name-step__suffix pointer-events-none absolute inset-y-0 right-3 flex items-center font-mono text-base md:text-sm">
            .chain
          </span>
        </div>
        <div id={hintId} className="chain-name-step__hint">
          <p>{t('chainNameStep.hint')}</p>
          <p>{t('chainNameStep.shorter')}</p>
        </div>

        <div id={statusId} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs" aria-live="polite">
          <div className="min-w-0">{status}</div>
          {isSponsored && (
            <Badge className="chain-name-step__free border-transparent">{t('messages.chainNameSponsorFree')}</Badge>
          )}
        </div>
        {busy && (
          <p className="chain-name-step__progress mt-3 flex items-center gap-2 text-xs" role="status">
            <Spinner className="h-4 w-4 shrink-0" />
            {t('chainNameStep.confirmInWallet')}
          </p>
        )}
        {error && <p className="chain-name-step__bad mt-3 text-xs" role="alert">{error}</p>}
        {submitted || needsRetry ? (
          <button
            type="button"
            className="ui-primary ui-wrap-action mt-4 w-full px-4 font-semibold"
            onClick={submitted ? onRecheck : () => setRetry((n) => n + 1)}
          >
            {t('buttons.retry')}
          </button>
        ) : (
          <button
            type="button"
            className="ui-primary ui-wrap-action mt-4 inline-flex w-full items-center justify-center gap-2 px-4 font-semibold disabled:opacity-50"
            onClick={onClaim}
            disabled={claimDisabled}
          >
            {(busy || checking) && <Spinner className="h-4 w-4" />}
            {claimLabel}
          </button>
        )}
      </div>
    </div>
  );
};

export default ChainNameStep;
