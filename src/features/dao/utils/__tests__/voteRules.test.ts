import { describe, expect, it } from 'vitest';
import { VOTE_TYPE } from 'bctsl-sdk';
import {
  DAO_VOTE_RULES, formatPercent, summarizeSubject, voterActions, voteStatus, voteTally,
} from '../voteRules';

const E18 = 10n ** 18n;
const AK = 'ak_46WPtSJH9Mc1rNbRaWo6k2v6Bm8dc1FuCFxS2n6gFo7M27Ucu';

const state = (yes: bigint, no: bigint, close = 100) => ({
  vote_state: new Map([[true, yes], [false, no]]),
  close_height: BigInt(close),
});

describe('voteRules', () => {
  it('uses the thresholds the DAO contract checks in apply_vote_subject', () => {
    expect(DAO_VOTE_RULES.passYesPercent).toBe(55);
    expect(DAO_VOTE_RULES.passTurnoutPercent).toBe(10);
    expect(DAO_VOTE_RULES.durationBlocks).toBe(6720);
    expect(DAO_VOTE_RULES.createFeeAettos).toBe(555n * E18);
  });

  it('computes yes share over voted stake and turnout over supply', () => {
    const tally = voteTally(state(68n * E18, 32n * E18), 1000n * E18);
    expect(tally.yesPercent).toBe(68);
    expect(tally.turnoutPercent).toBe(10);
    expect(tally.meetsRules).toBe(true);
  });

  it('fails a vote below 55% yes or below 10% turnout, with integer maths like the contract', () => {
    // 54.9% yes -> 54 in integer division
    expect(voteTally(state(549n, 451n), 5000n).meetsRules).toBe(false);
    // 9.99% turnout
    expect(voteTally(state(999n, 0n), 10000n).meetsRules).toBe(false);
    expect(voteTally(state(1000n, 0n), 10000n).meetsRules).toBe(true);
    expect(voteTally(state(0n, 0n), 10000n).meetsRules).toBe(false);
  });

  it('shows a share just under a pass mark below it, never as the mark itself', () => {
    expect(formatPercent(voteTally(state(546n, 454n), 1000n).yesPercent, 'en')).toBe('54');
    expect(formatPercent(54.99, 'en')).toBe('54');
    expect(formatPercent(9.99, 'en')).toBe('9.9');
    expect(formatPercent(55, 'en')).toBe('55');
    expect(formatPercent(4, 'en')).toBe('4');
    expect(formatPercent(0, 'en')).toBe('0');
  });

  it('maps height, apply window and result to a status', () => {
    const passing = state(80n, 20n, 100);
    const args = { applied: false, voteTimeout: 960, tokenSupply: 500n };
    expect(voteStatus({ ...args, voteState: passing, height: 99 })).toBe('open');
    expect(voteStatus({ ...args, voteState: passing, height: 100 })).toBe('passed');
    expect(voteStatus({ ...args, voteState: passing, height: 1060 })).toBe('passed');
    expect(voteStatus({ ...args, voteState: passing, height: 1061 })).toBe('expired');
    expect(voteStatus({ ...args, voteState: state(40n, 60n), height: 200 })).toBe('failed');
    expect(voteStatus({
      ...args, applied: true, voteState: passing, height: 5000,
    })).toBe('applied');
  });

  it('allows only what the contracts allow', () => {
    const position = { amount: 5n, agreed: true, withdrawn: false };
    const open = {
      closeHeight: 200, height: 199, status: 'open' as const, position: undefined, hasAccount: true,
    };
    const closed = { ...open, height: 200 };
    expect(voterActions(open)).toMatchObject({ canVote: true, canRevoke: false });
    expect(voterActions({ ...open, position })).toMatchObject({
      canVote: false, canRevoke: true, canWithdraw: false,
    });
    expect(voterActions({ ...closed, status: 'failed', position })).toMatchObject({
      canRevoke: false, canWithdraw: true, canApply: false,
    });
    expect(voterActions({ ...closed, status: 'passed' }).canApply).toBe(true);
    expect(voterActions({ ...closed, position: { ...position, withdrawn: true } }).canWithdraw).toBe(false);
    expect(voterActions({ ...open, hasAccount: false }).canVote).toBe(false);
  });

  it('lets voters take tokens back without a status, but not vote or apply', () => {
    const position = { amount: 5n, agreed: true, withdrawn: false };
    const unknown = {
      closeHeight: 200, height: 199, status: undefined, position, hasAccount: true,
    };
    expect(voterActions(unknown)).toEqual({
      canVote: false, canRevoke: true, canWithdraw: false, canApply: false,
    });
    expect(voterActions({ ...unknown, height: 200 })).toEqual({
      canVote: false, canRevoke: false, canWithdraw: true, canApply: false,
    });
  });

  it('summarises every subject type in plain terms', () => {
    expect(summarizeSubject({ [VOTE_TYPE.VotePayoutAmount]: [AK, 15n * E18] } as any))
      .toEqual({ kind: 'payout', account: AK, amountAettos: 15n * E18 });
    expect(summarizeSubject({ [VOTE_TYPE.VotePayout]: [AK] } as any).kind).toBe('payoutAll');
    expect(summarizeSubject({ [VOTE_TYPE.DeleteModerator]: [AK] } as any).kind).toBe('removeModerator');
    expect(summarizeSubject({ [VOTE_TYPE.ChangeMinimumTokenThreshold]: [E18] } as any).tokenAmount).toBe(E18);
    expect(summarizeSubject(undefined).kind).toBe('unknown');
  });
});
