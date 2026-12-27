import {
  ReactElement, useLayoutEffect, useRef, useState,
} from 'react';
import { Encoded, Encoding, isAddressValid } from '@aeternity/aepp-sdk';
import BigNumber from 'bignumber.js';
import { VOTE_TYPE, VoteMetadata, VoteSubject } from 'bctsl-sdk';
import {
  Info, CalendarDays, ChevronLeft, ChevronRight, ChevronDown, Coins, HandCoins, Repeat,
  SlidersHorizontal, UserMinus, UserPlus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { useTabDraft } from '@/hooks/useTabDraft';
import { safeHref } from '@/utils/safeHref';
import {
  DAO_VOTE_RULES, EVENT_FIELD_MAX, encodeEventDescription, eventLine, formatBlockDuration,
  formatEventDate, formatUnits, formatVoteAmount,
} from '../utils/voteRules';
import { FundFee } from './funds/FundGuide';
import { daoErrorKey } from '../utils/daoErrors';

export type CreateKind = 'event' | 'payout' | 'payoutAll' | 'addModerator' | 'removeModerator' | 'minimumTokens' | 'changeDao';

const KINDS: { kind: CreateKind; Icon: typeof Coins }[] = [
  { kind: 'event', Icon: CalendarDays },
  { kind: 'payout', Icon: HandCoins },
  { kind: 'payoutAll', Icon: Coins },
  { kind: 'addModerator', Icon: UserPlus },
  { kind: 'removeModerator', Icon: UserMinus },
  { kind: 'minimumTokens', Icon: SlidersHorizontal },
  { kind: 'changeDao', Icon: Repeat },
];

const ACCOUNT_KINDS: CreateKind[] = ['event', 'payout', 'payoutAll', 'addModerator', 'removeModerator'];

export interface CreateDraft {
  kind: CreateKind;
  account: string;
  amount: string;
  description: string;
  link: string;
  eventName: string;
  eventCity: string;
  /** `YYYY-MM-DD` from the date input. */
  eventDate: string;
}

type ErrorField = 'account' | 'amount' | 'description' | 'link' | 'eventName' | 'eventCity' | 'eventDate';
export type CreateErrors = Partial<Record<ErrorField, string>>;

const isPayoutKind = (kind: CreateKind) => kind === 'event' || kind === 'payout';

// The reader's calendar day, as the date input shows it (toISOString alone gives the UTC day).
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
  .toISOString().slice(0, 10);

/**
 * The description the contract stores: the event line first for event votes, the reason otherwise.
 */
export function draftDescription(draft: CreateDraft) {
  if (draft.kind !== 'event') return draft.description.trim();
  return encodeEventDescription(
    { name: draft.eventName, city: draft.eventCity, date: draft.eventDate },
    draft.description,
  );
}

/** Characters left for the reason once the event line takes its share of the contract limit. */
export function descriptionLimit(draft: CreateDraft) {
  if (draft.kind !== 'event') return DAO_VOTE_RULES.descriptionMaxLength;
  const line = eventLine({
    name: draft.eventName || ' ', city: draft.eventCity || ' ', date: draft.eventDate || '0000-00-00',
  });
  return Math.max(0, DAO_VOTE_RULES.descriptionMaxLength - line.length - 1);
}

const toBaseUnits = (value: string) => BigInt(
  new BigNumber(value).shiftedBy(18).integerValue(BigNumber.ROUND_DOWN).toFixed(),
);

/** `pct` percent of an aettos amount, in AE with two decimals, rounded down. */
const percentOf = (aettos: bigint, pct: number) => new BigNumber(aettos.toString())
  .times(pct)
  .div(100)
  .shiftedBy(-18)
  .decimalPlaces(2, BigNumber.ROUND_DOWN)
  .toFixed();

/** Checks a draft the way the contracts will; returns i18n keys under `dao`. */
export function validateDraft(draft: CreateDraft, treasuryAettos?: bigint): CreateErrors {
  const errors: CreateErrors = {};
  const account = draft.account.trim();
  if (ACCOUNT_KINDS.includes(draft.kind)) {
    if (!account) errors.account = 'voting.create.errors.accountRequired';
    else if (!isAddressValid(account, Encoding.AccountAddress)) errors.account = 'voting.create.errors.accountInvalid';
  }
  if (draft.kind === 'changeDao') {
    if (!account) errors.account = 'voting.create.errors.daoRequired';
    else if (!isAddressValid(account, Encoding.ContractAddress)) errors.account = 'voting.create.errors.daoInvalid';
  }
  if (isPayoutKind(draft.kind) || draft.kind === 'minimumTokens') {
    const amount = new BigNumber(draft.amount.trim());
    if (!draft.amount.trim()) errors.amount = 'voting.create.errors.amountRequired';
    else if (!amount.isFinite() || (isPayoutKind(draft.kind) ? amount.lte(0) : amount.lt(0))) {
      errors.amount = 'voting.create.errors.amountInvalid';
    } else if (amount.decimalPlaces()! > 18) errors.amount = 'voting.create.errors.amountInvalid';
    else if (isPayoutKind(draft.kind) && treasuryAettos != null
      && toBaseUnits(draft.amount.trim()) > treasuryAettos) {
      errors.amount = 'voting.create.errors.amountOverTreasury';
    }
  }
  if (draft.kind === 'event') {
    const name = draft.eventName.trim();
    const city = draft.eventCity.trim();
    if (!name) errors.eventName = 'voting.create.errors.eventNameRequired';
    else if (name.includes('|') || name.length > EVENT_FIELD_MAX.name) errors.eventName = 'voting.create.errors.eventNameInvalid';
    if (!city) errors.eventCity = 'voting.create.errors.eventCityRequired';
    else if (city.includes('|') || city.length > EVENT_FIELD_MAX.city) errors.eventCity = 'voting.create.errors.eventCityInvalid';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.eventDate)) errors.eventDate = 'voting.create.errors.eventDateRequired';
    else if (draft.eventDate < todayIso()) errors.eventDate = 'voting.create.errors.eventDatePast';
  }
  const description = draft.description.trim();
  if (!description) errors.description = 'voting.create.errors.descriptionRequired';
  else if (description.length > descriptionLimit(draft)) errors.description = 'voting.create.errors.descriptionTooLong';
  const link = draft.link.trim();
  if (link && !safeHref(link)) errors.link = 'voting.create.errors.linkInvalid';
  return errors;
}

export function draftToMetadata(draft: CreateDraft): VoteMetadata {
  const account = draft.account.trim();
  const amount = draft.amount.trim();
  let subject: VoteSubject;
  switch (draft.kind) {
    case 'event':
    case 'payout':
      subject = {
        [VOTE_TYPE.VotePayoutAmount]: [account as Encoded.AccountAddress, toBaseUnits(amount)],
      };
      break;
    case 'payoutAll':
      subject = { [VOTE_TYPE.VotePayout]: [account as Encoded.AccountAddress] };
      break;
    case 'addModerator':
      subject = { [VOTE_TYPE.AddModerator]: [account as Encoded.AccountAddress] };
      break;
    case 'removeModerator':
      subject = { [VOTE_TYPE.DeleteModerator]: [account as Encoded.AccountAddress] };
      break;
    case 'minimumTokens':
      subject = { [VOTE_TYPE.ChangeMinimumTokenThreshold]: [toBaseUnits(amount)] };
      break;
    case 'changeDao':
    default:
      // The contract takes the new DAO as an `address`, which is the contract key with an
      // ak_ prefix.
      subject = { [VOTE_TYPE.ChangeDAO]: [account.replace(/^ct_/, 'ak_') as Encoded.AccountAddress] };
      break;
  }
  return { subject, description: draftDescription(draft), link: draft.link.trim() };
}

interface VoteCreateFormProps {
  draftScope: string;
  wallet?: string | null;
  tokenLabel: string;
  initialKind?: 'event' | 'payout';
  tokenSymbol: string;
  treasuryAettos?: bigint;
  /** Account AE balance in aettos, when a wallet is connected. */
  aeBalanceAettos?: bigint;
  connected: boolean;
  /** A vote was paid for and its outcome is still unknown: nothing more may be sent. */
  sent: boolean;
  /** Why the vote sent before did not come to be. */
  failure?: Error;
  onCancel: () => void;
  onCreate: (metadata: VoteMetadata) => Promise<void>;
  /** Whether the sale could be handed to this contract; rejects when that can't be found out. */
  canReplaceDao: (newDao: Encoded.ContractAddress) => Promise<boolean>;
}

const VoteCreateForm = ({
  tokenLabel, tokenSymbol, treasuryAettos, aeBalanceAettos, connected, sent, failure, onCancel,
  onCreate, canReplaceDao, draftScope, wallet, initialKind = 'event',
}: VoteCreateFormProps) => {
  const { t, i18n } = useTranslation('dao');
  const { t: common } = useTranslation('common');
  const [expanded, setExpanded] = useState(false);
  const [step, setStep] = useState<'details' | 'review'>('details');
  const blank: CreateDraft = {
    kind: initialKind, account: '', amount: '', description: '', link: '', eventName: '', eventCity: '', eventDate: '',
  };
  const {
    value: draft, update: setDraft, saved, discard,
  } = useTabDraft<CreateDraft>(
    `proposal:${draftScope}:${initialKind}`,
    wallet,
    blank,
    (value) => KINDS.some(({ kind }) => kind === value.kind)
      && (Object.keys(blank) as (keyof CreateDraft)[]).every((name) => typeof value[name] === 'string'),
  );
  const [errors, setErrors] = useState<CreateErrors>({});
  const [ack, setAck] = useState(false);
  const [checkingDao, setCheckingDao] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string>();

  // An answer about the new DAO only counts for the draft it was asked for.
  const daoCheck = useRef(0);
  const cancelDaoCheck = () => {
    daoCheck.current += 1;
    setCheckingDao(false);
  };

  const update = (field: keyof CreateDraft, value: string) => {
    cancelDaoCheck();
    setAck(false);
    setDraft((d) => ({ ...d, [field]: value }));
    if (errors[field as keyof CreateErrors]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const treasury = treasuryAettos != null
    ? formatUnits(treasuryAettos, 18, i18n.language)
    : undefined;
  const needsAccount = draft.kind !== 'minimumTokens';
  const needsAmount = isPayoutKind(draft.kind) || draft.kind === 'minimumTokens';
  const isEvent = draft.kind === 'event';
  const recipientLater = !connected && isPayoutKind(draft.kind) && !draft.account.trim();
  const lastWallet = useRef(wallet);
  useLayoutEffect(() => {
    if (lastWallet.current === wallet) return;
    const switched = !!lastWallet.current;
    lastWallet.current = wallet;
    cancelDaoCheck();
    setAck(false);
    setErrors({});
    setSubmitError(undefined);
    if (switched || (isPayoutKind(draft.kind) && !draft.account.trim())) setStep('details');
  }, [wallet, draft.kind, draft.account]);
  const maxDescription = descriptionLimit(draft);
  let accountHelpKey = 'voting.create.accountHelp';
  if (draft.kind === 'changeDao') accountHelpKey = 'voting.create.daoHelp';
  else if (isEvent) accountHelpKey = 'voting.create.organiserHelp';
  const notEnoughAe = aeBalanceAettos != null && aeBalanceAettos < DAO_VOTE_RULES.createFeeAettos;
  const fee = DAO_VOTE_RULES.createFeeAe.toLocaleString(i18n.language);

  const editor = useRef<HTMLElement>(null);
  const focusError = useRef(false);
  useLayoutEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    const first = editor.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.focus({ preventScroll: true });
    first?.scrollIntoView?.({ block: 'center' });
  }, [errors]);

  const review = async () => {
    const next = validateDraft(draft, treasuryAettos);
    // A visitor can preview the project before they have a payout address.
    if (recipientLater) delete next.account;
    focusError.current = Object.keys(next).length > 0;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    if (draft.kind === 'changeDao') {
      daoCheck.current += 1;
      const check = daoCheck.current;
      setCheckingDao(true);
      const problem = await canReplaceDao(draft.account.trim() as Encoded.ContractAddress).then(
        (compatible) => (compatible ? undefined : 'voting.create.errors.daoIncompatible'),
        () => 'voting.create.errors.daoCheckFailed',
      );
      if (check !== daoCheck.current) return;
      setCheckingDao(false);
      if (problem) {
        focusError.current = true;
        setErrors({ account: problem });
        return;
      }
    }
    setAck(false);
    setStep('review');
    window.scrollTo({ top: 0 });
    setSubmitError(undefined);
  };

  const submit = async () => {
    if (!connected || !wallet || !ack || submitting || sent || notEnoughAe) return;
    const invalid = validateDraft(draft, treasuryAettos);
    if (Object.keys(invalid).length) {
      setErrors(invalid);
      setAck(false);
      setStep('details');
      return;
    }
    setSubmitting(true);
    setSubmitError(undefined);
    try {
      await onCreate(draftToMetadata(draft));
      discard();
    } catch (error) {
      setSubmitError(t(daoErrorKey(error)));
    } finally {
      setSubmitting(false);
    }
  };

  const field = (
    name: keyof CreateErrors,
    label: string,
    help: string | undefined,
    control: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string }) => ReactElement,
  ) => {
    const id = `dao-v-${name}`;
    return (
      <div className="dao-v-field">
        <label htmlFor={id}>{label}</label>
        {control({ id, 'aria-invalid': !!errors[name], 'aria-describedby': `${id}-help` })}
        {errors[name]
          ? <p className="dao-v-error" id={`${id}-help`} role="alert">{t(errors[name]!, { max: maxDescription })}</p>
          : help && <p className="dao-v-help" id={`${id}-help`}>{help}</p>}
      </div>
    );
  };

  const failureText = submitError ?? (failure && t(daoErrorKey(failure)));
  const outcomeNote = sent ? (
    <div className="dao-v-note dao-v-note--warn" role="status">
      <Info aria-hidden="true" />
      <div>
        <strong>{t('voting.create.sentTitle')}</strong>
        <p>{t('voting.create.sentText', { fee })}</p>
      </div>
    </div>
  ) : failureText && (
    <div className="dao-v-note dao-v-note--error" role="alert"><p>{failureText}</p></div>
  );

  // All the decimals that are sent: the default of three would show 0.0001 AE as 0.
  const reviewing = step === 'review' && lastWallet.current === wallet;
  const actionText = t(`voting.create.action.${draft.kind}`, {
    amount: reviewing && needsAmount
      ? formatVoteAmount(toBaseUnits(draft.amount.trim()), i18n.language)
      : '',
    symbol: tokenSymbol,
  });

  const option = ({ kind, Icon }: typeof KINDS[number]) => (
    <label
      key={kind}
      htmlFor={`dao-v-type-${kind}`}
      className={`dao-v-type${draft.kind === kind ? ' is-checked' : ''}`}
    >
      <input
        id={`dao-v-type-${kind}`}
        type="radio"
        name="dao-v-kind"
        value={kind}
        checked={draft.kind === kind}
        onChange={() => {
          cancelDaoCheck();
          setAck(false);
          setDraft((d) => ({ ...d, kind }));
          setErrors({});
        }}
      />
      {(kind === 'event' || kind === 'payout') ? (
        <img src={`/manifesto/${kind === 'payout' ? 'writer' : 'concert'}.webp`} alt="" />
      ) : <Icon aria-hidden="true" />}
      <span>
        <strong>{t(`voting.create.kinds.${kind}.title`)}</strong>
        <small>{t(`voting.create.kinds.${kind}.text`, { symbol: tokenSymbol })}</small>
      </span>
    </label>
  );

  if (reviewing) {
    return (
      <section className="dao-v-card fund-form" aria-labelledby="dao-v-create-title">
        <button type="button" className="dao-v-back" onClick={() => { setStep('details'); window.scrollTo({ top: 0 }); }}>
          <ChevronLeft size={16} aria-hidden="true" />
          {t('voting.create.editDetails')}
        </button>
        <div className="dao-v-panel-head">
          <h2 id="dao-v-create-title">{t('voting.create.reviewTitle')}</h2>
          <span className="dao-v-muted">{t('voting.create.step', { step: 2, total: 2 })}</span>
        </div>
        <dl className="dao-v-summary">
          {isEvent && (
            <div>
              <dt>{t('voting.create.summary.event')}</dt>
              <dd>
                {t('voting.event.line', {
                  name: draft.eventName.trim(),
                  city: draft.eventCity.trim(),
                  date: formatEventDate(draft.eventDate, i18n.language),
                })}
              </dd>
            </div>
          )}
          <div>
            <dt>{t('voting.create.summary.action')}</dt>
            <dd>{actionText}</dd>
          </div>
          {needsAccount && (
            <div>
              <dt>{t(`voting.create.accountLabelShort.${draft.kind}`)}</dt>
              <dd>{recipientLater ? common('personal.later') : draft.account.trim()}</dd>
            </div>
          )}
          <div>
            <dt>{t('voting.create.summary.why')}</dt>
            <dd dir="auto">{draft.description.trim()}</dd>
          </div>
          {draft.link.trim() && (
            <div>
              <dt>{t('voting.create.summary.link')}</dt>
              <dd>{draft.link.trim()}</dd>
            </div>
          )}
          <div>
            <dt>{t('voting.create.summary.ends')}</dt>
            <dd>
              {t('voting.create.summary.endsValue', {
                duration: formatBlockDuration(DAO_VOTE_RULES.durationBlocks, i18n.language),
              })}
            </dd>
          </div>
        </dl>
        <div className="dao-v-note dao-v-note--warn">
          <Coins aria-hidden="true" />
          <div>
            <strong>{t('voting.create.feeTitle', { fee })}</strong>
            <p>{t('voting.create.feeText', { token: tokenLabel })}</p>
          </div>
        </div>
        {notEnoughAe && !sent && (
          <div className="dao-v-note dao-v-note--error" role="alert">
            <p>{t('voting.create.notEnoughAe', { fee })}</p>
          </div>
        )}
        {connected && (
        <div className="dao-v-confirm">
          <Checkbox
            id="dao-v-fee-ack"
            checked={ack}
            onCheckedChange={(checked) => setAck(checked === true)}
            className="mt-0.5 h-5 w-5 border-[#2871ed] data-[state=checked]:bg-[#2871ed] data-[state=checked]:text-white"
          />
          <label htmlFor="dao-v-fee-ack">{t('voting.create.ack', { fee })}</label>
        </div>
        )}
        {outcomeNote}
        <div className="dao-v-actions">
          <Button type="button" variant="outline" className="dao-v-btn ui-secondary" onClick={() => { setStep('details'); window.scrollTo({ top: 0 }); }}>
            {t('voting.create.back')}
          </Button>
          {connected ? (
            <Button
              type="button"
              className="dao-v-btn ui-primary"
              disabled={!ack || submitting || sent || notEnoughAe}
              aria-busy={submitting}
              onClick={submit}
            >
              {submitting ? t('voting.create.creating') : t('voting.create.submit', { fee })}
            </Button>
          ) : (
            <ConnectWalletButton label={t('voting.create.connectToCreate')} />
          )}
        </div>
      </section>
    );
  }

  return (
    <section ref={editor} className="dao-v-card fund-form" aria-labelledby="dao-v-create-title">
      <div className="dao-v-panel-head">
        <h2 id="dao-v-create-title">{t('voting.create.title')}</h2>
        <span className="dao-v-muted">{t('voting.create.step', { step: 1, total: 2 })}</span>
      </div>
      {!connected && (
        <p className="draft-note">
          {saved && common('personal.tabSaved')}
          {' '}
          {common('personal.proposalHint')}
        </p>
      )}
      <FundFee />
      {outcomeNote}
      <fieldset className="dao-v-types">
        <legend>{t('voting.create.whatLabel')}</legend>
        {KINDS.slice(0, 2).map(option)}
        <button
          type="button"
          className="fund-more"
          aria-expanded={expanded}
          aria-controls="fund-options"
          onClick={() => setExpanded(!expanded)}
        >
          {common('funds.other')}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <div id="fund-options" hidden={!expanded}>
          {KINDS.slice(2).map(option)}
        </div>
        {!expanded && !isPayoutKind(draft.kind) && (
          <div className="fund-selection">{t(`voting.create.kinds.${draft.kind}.title`)}</div>
        )}
      </fieldset>

      {isEvent && (
        <>
          {field('eventName', t('voting.create.eventNameLabel'), t('voting.create.eventNameHelp'), (props) => (
            <Input
              {...props}
              className="dao-v-input"
              dir="auto"
              autoComplete="off"
              placeholder={tokenLabel === '#MUSIC' ? common('funds.eventSample') : undefined}
              maxLength={EVENT_FIELD_MAX.name}
              value={draft.eventName}
              onChange={(e) => update('eventName', e.target.value)}
            />
          ))}
          <div className="dao-v-two">
            {field('eventCity', t('voting.create.eventCityLabel'), undefined, (props) => (
              <Input
                {...props}
                className="dao-v-input"
                dir="auto"
                autoComplete="address-level2"
                maxLength={EVENT_FIELD_MAX.city}
                value={draft.eventCity}
                onChange={(e) => update('eventCity', e.target.value)}
              />
            ))}
            {field('eventDate', t('voting.create.eventDateLabel'), undefined, (props) => (
              <Input
                {...props}
                className="dao-v-input"
                type="date"
                min={todayIso()}
                value={draft.eventDate}
                onChange={(e) => update('eventDate', e.target.value)}
              />
            ))}
          </div>
        </>
      )}

      {needsAmount && field(
        'amount',
        isPayoutKind(draft.kind) ? t('voting.create.amountLabel') : t('voting.create.minimumLabel', { symbol: tokenSymbol }),
        draft.kind === 'minimumTokens'
          ? t('voting.create.minimumHelp', { symbol: tokenSymbol })
          : treasury && t('voting.create.amountHelp', { treasury }),
        (props) => (
          <div className="dao-v-amount">
            <Input
              {...props}
              className="dao-v-input"
              inputMode="decimal"
              autoComplete="off"
              value={draft.amount}
              placeholder="0"
              onChange={(e) => update('amount', e.target.value.replace(',', '.'))}
            />
            <span>{isPayoutKind(draft.kind) ? 'AE' : tokenSymbol}</span>
          </div>
        ),
      )}
      {isPayoutKind(draft.kind) && treasuryAettos != null && treasuryAettos > 0n && (
        <div className="dao-v-quick" role="group" aria-label={t('voting.create.quickAmounts')}>
          {[10, 25, 50].map((pct) => (
            <Button
              key={pct}
              type="button"
              variant="outline"
              className="dao-v-btn ui-secondary"
              onClick={() => update('amount', percentOf(treasuryAettos, pct))}
            >
              {t('voting.create.percentOfTreasury', { percent: pct })}
            </Button>
          ))}
        </div>
      )}
      {needsAccount && field(
        'account',
        t(`voting.create.accountLabel.${draft.kind}`),
        !connected && isPayoutKind(draft.kind) ? common('personal.addressHint') : t(accountHelpKey),
        (props) => (
          <Input
            {...props}
            className="dao-v-input font-mono"
            autoComplete="off"
            spellCheck={false}
            value={draft.account}
            placeholder={draft.kind === 'changeDao' ? 'ct_…' : 'ak_…'}
            onChange={(e) => update('account', e.target.value)}
          />
        ),
      )}

      {wallet && isPayoutKind(draft.kind) && draft.account !== wallet && (
        <button type="button" className="dao-v-back" onClick={() => update('account', wallet)}>
          {common('personal.mine')}
        </button>
      )}

      {field(
        'description',
        t('voting.create.descriptionLabel'),
        t('voting.create.descriptionHelp', {
          count: draft.description.trim().length,
          max: maxDescription,
        }),
        (props) => (
          <Textarea
            {...props}
            className="dao-v-input"
            dir="auto"
            placeholder={tokenLabel === '#MUSIC' && isPayoutKind(draft.kind)
              ? common(isEvent ? 'funds.eventPitch' : 'funds.projectPitch') : undefined}
            value={draft.description}
            maxLength={maxDescription}
            onChange={(e) => update('description', e.target.value)}
          />
        ),
      )}

      {field(
        'link',
        t('voting.create.linkLabel'),
        t('voting.create.linkHelp'),
        (props) => (
          <Input
            {...props}
            className="dao-v-input"
            type="url"
            inputMode="url"
            value={draft.link}
            placeholder="https://"
            onChange={(e) => update('link', e.target.value)}
          />
        ),
      )}

      <div className="dao-v-actions">
        <Button type="button" variant="outline" className="dao-v-btn ui-secondary" onClick={onCancel}>
          {t('voting.create.cancel')}
        </Button>
        <Button
          type="button"
          className="dao-v-btn ui-primary"
          disabled={checkingDao}
          aria-busy={checkingDao}
          onClick={review}
        >
          {checkingDao ? t('voting.create.checking') : t('voting.create.review')}
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
};

export default VoteCreateForm;
