import { ApiError } from '../api/generated';
import { UNLOCK_CANCELLED } from '../features/wallet/unlock-broker';
import { AccountChangedError } from './pinSigner';

export type SocialGraphAction = 'follow' | 'unfollow' | 'block' | 'unblock';

/**
 * Codes carried by the advisory precheck (HTTP body `error`) or by the
 * on-chain `require(...)` reason a signed transaction reverts with.
 */
export const SOCIAL_GRAPH_CODES = [
  'ALREADY_FOLLOWING',
  'NOT_FOLLOWING',
  'ALREADY_BLOCKED',
  'NOT_BLOCKED',
  'CANNOT_FOLLOW_SELF',
  'CANNOT_BLOCK_SELF',
  'BLOCKED',
  'BLOCKED_BY_SELF',
  'MAX_FOLLOWING_REACHED',
  'MAX_BLOCKED_REACHED',
  'FOLLOW_COOLDOWN',
  'FROZEN',
  'IMPORTING',
  'LOW_BALANCE',
  'INSUFFICIENT_NETWORK_FUNDS',
  'CONTRACT_CHANGED',
  'WRONG_NETWORK',
] as const;

export type SocialGraphCode = (typeof SOCIAL_GRAPH_CODES)[number];

/**
 * Bucket A: stale-state races and self-target guards. The user never caused a
 * real problem, so we re-read the relationship and repaint silently — no toast.
 */
export const SILENT_RECONCILE_CODES: ReadonlySet<string> = new Set<SocialGraphCode>([
  'ALREADY_FOLLOWING',
  'NOT_FOLLOWING',
  'ALREADY_BLOCKED',
  'NOT_BLOCKED',
  'CANNOT_FOLLOW_SELF',
  'CANNOT_BLOCK_SELF',
]);

/**
 * Pull the abort code out of whatever threw. Two sources carry it:
 *  - the generated client's `ApiError` from `POST /social-graph/precheck`
 *    (`body.error` / `body.message`, both set to the code);
 *  - an on-chain revert from aepp-sdk, where the `require(...)` reason is
 *    embedded in the error message (e.g. `... aborted with: BLOCKED`).
 */
export function extractSocialGraphCode(error: unknown): SocialGraphCode | null {
  if (error instanceof ApiError) {
    const body = error.body as { error?: string; message?: string } | undefined;
    const fromBody = body?.error ?? body?.message;
    if (fromBody && (SOCIAL_GRAPH_CODES as readonly string[]).includes(fromBody)) {
      return fromBody as SocialGraphCode;
    }
    // Generated HTTP error descriptions can list codes unrelated to this response.
    return null;
  }

  let message = '';
  if (error instanceof Error) message = error.message;
  else if (typeof error === 'string') message = error;

  if (message) {
    // Match the longest codes first so BLOCKED_BY_SELF is not shadowed by BLOCKED.
    const byLength = [...SOCIAL_GRAPH_CODES].sort((a, b) => b.length - a.length);
    const matched = byLength.find((code) => new RegExp(`\\b${code}\\b`).test(message));
    if (matched) return matched;
  }

  return null;
}

export type SocialGraphErrorInfo =
  | { kind: 'cancelled' }
  | { kind: 'silent'; code: SocialGraphCode }
  | {
      kind: 'surface';
      /** null when the error carries no contract code; the copy never shows the raw error. */
      code: SocialGraphCode | null;
      /** i18n key under `common.socialGraph.errors`. */
      messageKey: string;
      values?: Record<string, string>;
      /** BLOCKED_BY_SELF wants an inline unblock affordance next to the message. */
      offerUnblock?: boolean;
    };

function formatCap(value?: number): string {
  return typeof value === 'number' ? value.toLocaleString() : '';
}

const AE_DECIMALS_SHOWN = 4;

/** Aettos as AE with at most four decimals, rounded in the given direction. */
export function formatAettos(aettos: bigint, round: 'up' | 'down'): string {
  const unit = 10n ** BigInt(18 - AE_DECIMALS_SHOWN);
  let units = aettos / unit;
  if (round === 'up' && aettos % unit !== 0n) units += 1n;
  const scale = 10n ** BigInt(AE_DECIMALS_SHOWN);
  const fraction = (units % scale).toString().padStart(AE_DECIMALS_SHOWN, '0').replace(/0+$/, '');
  return fraction ? `${units / scale}.${fraction}` : `${units / scale}`;
}

/**
 * The SDK checks the balance after signing, the in-page wallet before its
 * prompt; both throw an `InvalidTxError` locally, so no request fails and
 * nothing else names the cause.
 */
function insufficientBalance(error: unknown): { cost: bigint; balance: bigint } | 'unparsed' | null {
  const { name, validation } = (error ?? {}) as { name?: string; validation?: unknown };
  if (name !== 'InvalidTxError' || !Array.isArray(validation)) return null;
  const entry = validation.find((v) => v?.key === 'InsufficientBalance');
  if (!entry) return null;
  const match = /balance (\d+) is not enough to execute the transaction that costs (\d+)/
    .exec(String(entry.message));
  return match ? { balance: BigInt(match[1]), cost: BigInt(match[2]) } : 'unparsed';
}

/**
 * Map a thrown error to how the UI should react. Caps come from the on-chain
 * config so the copy states the real limit rather than a hard-coded number.
 */
export function classifySocialGraphError(
  error: unknown,
  config?: { max_following?: number; max_blocked?: number },
): SocialGraphErrorInfo {
  const message = error instanceof Error && !(error instanceof ApiError) ? error.message : '';
  if (message === UNLOCK_CANCELLED
    || /transaction cancel(?:led|ed)|(?:rejected|denied) by user|user (?:rejected|denied)/i
      .test(message)) {
    return { kind: 'cancelled' };
  }
  if (error instanceof AccountChangedError) {
    return { kind: 'surface', code: null, messageKey: 'accountChanged' };
  }
  if (error instanceof ApiError && error.status === 503) {
    return { kind: 'surface', code: null, messageKey: 'graphCheckUnavailable' };
  }
  const funds = insufficientBalance(error);
  if (funds === 'unparsed') {
    return { kind: 'surface', code: null, messageKey: 'socialGraph.errors.insufficientFundsUnknown' };
  }
  if (funds) {
    const balance = formatAettos(funds.balance, 'down');
    return {
      kind: 'surface',
      code: null,
      messageKey: 'socialGraph.errors.insufficientFunds',
      // Never understate the cost or overstate the balance.
      values: {
        cost: formatAettos(funds.cost, 'up'),
        balance: funds.balance > 0n && balance === '0' ? `<${formatAettos(funds.balance, 'up')}` : balance,
      },
    };
  }
  const code = extractSocialGraphCode(error);

  if (code && SILENT_RECONCILE_CODES.has(code)) {
    return { kind: 'silent', code };
  }

  switch (code) {
    case 'BLOCKED':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.blocked' };
    case 'BLOCKED_BY_SELF':
      return {
        kind: 'surface',
        code,
        messageKey: 'socialGraph.errors.blockedBySelf',
        offerUnblock: true,
      };
    case 'MAX_FOLLOWING_REACHED':
      return {
        kind: 'surface',
        code,
        messageKey: 'socialGraph.errors.maxFollowing',
        values: { max: formatCap(config?.max_following) },
      };
    case 'MAX_BLOCKED_REACHED':
      return {
        kind: 'surface',
        code,
        messageKey: 'socialGraph.errors.maxBlocked',
        values: { max: formatCap(config?.max_blocked) },
      };
    case 'FOLLOW_COOLDOWN':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.cooldown' };
    case 'FROZEN':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.frozen' };
    case 'IMPORTING':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.importing' };
    case 'LOW_BALANCE':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.lowBalance' };
    case 'INSUFFICIENT_NETWORK_FUNDS':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.insufficientFundsUnknown' };
    case 'CONTRACT_CHANGED':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.contractChanged' };
    case 'WRONG_NETWORK':
      return { kind: 'surface', code, messageKey: 'socialGraph.errors.wrongNetwork' };
    default:
      return { kind: 'surface', code: null, messageKey: 'socialGraph.errors.generic' };
  }
}
