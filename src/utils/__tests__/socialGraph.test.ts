import { InvalidTxError } from '@aeternity/aepp-sdk';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/generated';
import { UNLOCK_CANCELLED } from '../../features/wallet/unlock-broker';
import {
  classifySocialGraphError,
  extractSocialGraphCode,
  formatAettos,
  SILENT_RECONCILE_CODES,
} from '../socialGraph';
import { AccountChangedError } from '../pinSigner';

/**
 * The abort code reaches the client two ways: the advisory precheck throws an
 * `ApiError` whose body carries `error`/`message`, and a signed transaction that
 * still races the chain reverts with the `require(...)` reason in its message.
 * Both must map to the same behaviour, and nothing raw may reach the user.
 */
function apiError(status: number, code: string, description = code): ApiError {
  return new ApiError(
    { method: 'POST', url: '/api/social-graph/precheck' } as any,
    {
      url: '/api/social-graph/precheck', ok: false, status, statusText: '', body: { statusCode: status, error: code, message: code },
    },
    description,
  );
}

describe('extractSocialGraphCode', () => {
  it('reads the code from a precheck ApiError body', () => {
    expect(extractSocialGraphCode(apiError(409, 'ALREADY_FOLLOWING'))).toBe('ALREADY_FOLLOWING');
    expect(extractSocialGraphCode(apiError(403, 'BLOCKED'))).toBe('BLOCKED');
  });

  it('ignores codes listed in a generated HTTP error description', () => {
    const description = 'Stale-state or cap: ALREADY_FOLLOWING, NOT_FOLLOWING, BLOCKED_BY_SELF.';
    expect(extractSocialGraphCode(apiError(409, 'UNKNOWN_CONFLICT', description))).toBeNull();
  });

  it('reads the code from an on-chain revert message', () => {
    expect(
      extractSocialGraphCode(new Error('Invocation failed: "MAX_FOLLOWING_REACHED"')),
    ).toBe('MAX_FOLLOWING_REACHED');
  });

  it('does not let BLOCKED shadow BLOCKED_BY_SELF in a revert string', () => {
    expect(
      extractSocialGraphCode(new Error('transaction aborted with: BLOCKED_BY_SELF')),
    ).toBe('BLOCKED_BY_SELF');
  });

  it('returns null when no known code is present', () => {
    expect(extractSocialGraphCode(new Error('network timeout'))).toBeNull();
    expect(extractSocialGraphCode(undefined)).toBeNull();
  });
});

describe('classifySocialGraphError — bucket A, reconcile silently', () => {
  it.each([...SILENT_RECONCILE_CODES])('treats %s as silent', (code) => {
    const info = classifySocialGraphError(apiError(409, code));
    expect(info.kind).toBe('silent');
  });
});

describe('classifySocialGraphError — bucket B, surface actionable copy', () => {
  it('reports an unavailable precheck separately from low balance', () => {
    expect(classifySocialGraphError(apiError(503, 'Service Unavailable'))).toMatchObject({ messageKey: 'graphCheckUnavailable' });
    expect(classifySocialGraphError(apiError(409, 'LOW_BALANCE'))).toMatchObject({ messageKey: 'socialGraph.errors.lowBalance' });
  });
  it('says that the wallet moved to another account', () => {
    expect(classifySocialGraphError(new AccountChangedError())).toEqual({
      kind: 'surface', code: null, messageKey: 'accountChanged',
    });
  });
  it('uses funding guidance for a confirmed network fee shortfall', () => {
    const error = apiError(422, 'INSUFFICIENT_NETWORK_FUNDS', 'The caller has insufficient AE for network fees.');
    expect(classifySocialGraphError(error)).toEqual({
      kind: 'surface',
      code: 'INSUFFICIENT_NETWORK_FUNDS',
      messageKey: 'socialGraph.errors.insufficientFundsUnknown',
    });
  });

  it('BLOCKED is neutral with no reason', () => {
    const info = classifySocialGraphError(apiError(403, 'BLOCKED'));
    expect(info).toMatchObject({ kind: 'surface', messageKey: 'socialGraph.errors.blocked' });
    expect((info as any).offerUnblock).toBeUndefined();
  });

  it('BLOCKED_BY_SELF offers the inline unblock affordance', () => {
    const info = classifySocialGraphError(apiError(409, 'BLOCKED_BY_SELF'));
    expect(info).toMatchObject({
      kind: 'surface',
      messageKey: 'socialGraph.errors.blockedBySelf',
      offerUnblock: true,
    });
  });

  it('MAX_FOLLOWING_REACHED states the real cap from config', () => {
    const info = classifySocialGraphError(apiError(409, 'MAX_FOLLOWING_REACHED'), {
      max_following: 10000,
    });
    expect(info).toMatchObject({
      kind: 'surface',
      messageKey: 'socialGraph.errors.maxFollowing',
      values: { max: '10,000' },
    });
  });

  it('MAX_BLOCKED_REACHED states the real block cap', () => {
    const info = classifySocialGraphError(apiError(409, 'MAX_BLOCKED_REACHED'), {
      max_blocked: 10000,
    });
    expect(info).toMatchObject({ messageKey: 'socialGraph.errors.maxBlocked', values: { max: '10,000' } });
  });

  it('FOLLOW_COOLDOWN is mapped, never left to fall through', () => {
    const info = classifySocialGraphError(apiError(429, 'FOLLOW_COOLDOWN'));
    expect(info).toMatchObject({ kind: 'surface', messageKey: 'socialGraph.errors.cooldown' });
  });

  it('an unknown error falls back to generic copy, never the raw error', () => {
    const info = classifySocialGraphError(new Error('ECONNRESET'));
    expect(info).toEqual({ kind: 'surface', code: null, messageKey: 'socialGraph.errors.generic' });
  });
});

function insufficientBalance(message: string) {
  return new InvalidTxError(`Transaction verification errors: ${message}`, [
    { key: 'InsufficientBalance', message, checkedKeys: ['fee', 'gasLimit', 'gasPrice'] },
  ], 'tx_signed');
}

describe('classifySocialGraphError — what the wallet itself rejects', () => {
  it('names the network fee shortfall, cost rounded up and balance rounded down', () => {
    const info = classifySocialGraphError(insufficientBalance(
      'Account balance 10001900000000000 is not enough to execute the transaction that costs 25193568270000000',
    ));
    expect(info).toEqual({
      kind: 'surface',
      code: null,
      messageKey: 'socialGraph.errors.insufficientFunds',
      values: { cost: '0.0252', balance: '0.01' },
    });
  });

  it('still names the shortfall when the amounts cannot be read', () => {
    const info = classifySocialGraphError(insufficientBalance('Insufficient balance'));
    expect(info).toMatchObject({ messageKey: 'socialGraph.errors.insufficientFundsUnknown' });
  });

  it('leaves other verification failures to the generic copy', () => {
    const error = new InvalidTxError('Transaction verification errors: TTL expired', [
      { key: 'ExpiredTTL', message: 'TTL 1 is already expired', checkedKeys: ['ttl'] },
    ], 'tx_signed');
    expect(classifySocialGraphError(error)).toMatchObject({ messageKey: 'socialGraph.errors.generic' });
  });

  it('treats Cancel in the in-page sign prompt as a cancellation', () => {
    expect(classifySocialGraphError(new Error(UNLOCK_CANCELLED))).toEqual({ kind: 'cancelled' });
  });
});

describe('formatAettos', () => {
  it.each([
    [0n, 'up', '0'],
    [10n ** 18n, 'down', '1'],
    [10000000000000000n, 'down', '0.01'],
    [25193568270000000n, 'up', '0.0252'],
    [25193568270000000n, 'down', '0.0251'],
    [1n, 'up', '0.0001'],
    [1n, 'down', '0'],
    [123456789n * 10n ** 18n, 'down', '123456789'],
  ] as const)('%s aettos rounded %s is %s AE', (aettos, round, expected) => {
    expect(formatAettos(aettos, round)).toBe(expected);
  });
});
