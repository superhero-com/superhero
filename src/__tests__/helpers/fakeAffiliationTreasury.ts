import {
  encode, Encoding, InvalidTxError, MemoryAccount, NodeInvocationError, RpcRejectedByUserError,
} from '@aeternity/aepp-sdk';
import type { Encoded } from '@aeternity/aepp-sdk';
import {
  AciContractCallEncoder, ContractByteArrayEncoder, TypeResolver,
} from '@aeternity/aepp-calldata';
import TREASURY_ACI from 'bctsl-contracts/generated/AffiliationTreasury.aci.json';
import type { AffiliationTreasury } from 'bctsl-sdk';
import { middlewareResponse } from './fakeMiddleware';

const CONTRACT = 'AffiliationTreasury';
const AE = 10n ** 18n;
// Constants of AffiliationTreasury.aes.
const MINIMUM_REDEMPTION_FEE_COVER = 10n ** 15n;
const FEE_PRECISION = 100_000n;
const FEE_PERCENTAGES = [300n, 125n, 50n, 25n];
const UNIQUE_INVITEE_SPEND = 10n * AE;
const UNIQUE_INVITEE_COUNT = 4;

type UniqueInvitees = 'ThresholdReached' | { reached: Set<string>; waiting: Map<string, bigint> };
type InvitationCode = { inviter: string; amount: bigint; redeemed: boolean };

/** A call as the middleware lists it under `/v3/transactions`, before camel-casing. */
type MiddlewareCall = {
  hash: string;
  micro_time: number;
  tx: { function: string; caller_id: string; arguments: { type: string; value: unknown }[] };
};

/** A backend `/api/invitations` row. */
type InvitationRow = {
  inviter_address: string;
  receiver_address: string;
  claimed: boolean;
  claimer_address?: string;
  claimed_at?: string;
};

type SigningRequest = { entrypoint: string; caller: string };
type SelectedAccount = string | undefined | Promise<string | undefined>;

const contractTypes = TREASURY_ACI[TREASURY_ACI.length - 1].contract.typedefs;
const typeOf = (name: string) => contractTypes.find((type) => type.name === name)!.typedef;
const bytes = new ContractByteArrayEncoder();
const types = new TypeResolver();
const calls = new AciContractCallEncoder(TREASURY_ACI);

/** `value` as the SDK hands back `entrypoint`'s result: encoded, then decoded through the ACI. */
function decoded(entrypoint: string, value: unknown, type: string | object) {
  const encoded = bytes.encodeWithType(value, types.resolveType(type));
  return calls.decodeResult(CONTRACT, entrypoint, encoded);
}

// What the SDK throws when the contract aborts, or the node fails the call.
const aborted = (reason: string) => new NodeInvocationError(reason);
const missingKey = () => aborted('Maps: Key does not exist');
const insufficientBalance = (balance: bigint, cost: bigint) => new InvalidTxError(
  `Transaction verification errors: Account balance ${balance} is not enough to execute the transaction that costs ${cost}`,
  [],
  'tx_',
);

/**
 * The affiliation treasury (bctsl-contracts AffiliationTreasury.aes) with its state in memory,
 * behind the bctsl-sdk model the app calls. It accepts and refuses what the contract does, moves
 * AE the way its `Chain.spend` calls do, and returns reads as the SDK decodes them from the
 * contract's ACI. It also answers for the indexers: the middleware's calls and the backend's
 * invitation rows.
 *
 * Stateful calls are signed by `caller()`, the account the wallet has selected when it is asked.
 * Payout periods are left out: every reward counts as accumulated in the current one. Network
 * fees are left out too.
 */
export function createFakeAffiliationTreasury({ caller }: { caller: () => SelectedAccount }) {
  const balances = new Map<string, bigint>();
  const codes = new Map<string, InvitationCode>();
  const affiliationTree = new Map<string, string>();
  const rewards = new Map<string, bigint>();
  const uniqueInvitees = new Map<string, UniqueInvitees>();
  const middlewareCalls: MiddlewareCall[] = [];
  const invitationRows: InvitationRow[] = [];
  const heldReads = new Map<string, Promise<void>>();
  const signed: SigningRequest[] = [];
  let declineNext = false;
  let walletPaused: { requests: SigningRequest[]; resume: Promise<void> } | undefined;
  let txCount = 0;

  const balanceOf = (account: string) => balances.get(account) ?? 0n;
  const spend = (to: string, amount: bigint) => balances.set(to, balanceOf(to) + amount);

  async function read(account: string) {
    await heldReads.get(account);
  }

  async function selectedAccount() {
    const account = await caller();
    if (!account) throw new Error('No account selected');
    return account;
  }

  /** The wallet's part in a stateful call: it may wait, then sign or decline. */
  async function sign(request: SigningRequest) {
    if (walletPaused) {
      walletPaused.requests.push(request);
      await walletPaused.resume;
    }
    if (declineNext) {
      declineNext = false;
      throw new RpcRejectedByUserError();
    }
    signed.push(request);
  }

  /**
   * A stateful call as the SDK and the chain run it. bctsl-sdk passes no gas limit, so the SDK
   * first estimates gas in a dry-run that tops the caller up: the contract can refuse the call
   * before the wallet sees it, a low balance cannot. After signing, the SDK checks the balance
   * covers `value`. The chain runs the contract again when it mines the call, which can still
   * refuse it: another call may have been mined since the dry-run.
   */
  async function transact(
    entrypoint: string,
    signer: string,
    { value = 0n, refuse, apply }: { value?: bigint; refuse: () => void; apply: () => void },
  ) {
    refuse();
    await sign({ entrypoint, caller: signer });
    if (balanceOf(signer) < value) throw insufficientBalance(balanceOf(signer), value);
    refuse();
    balances.set(signer, balanceOf(signer) - value);
    apply();
  }

  function index(callerId: string, fn: string, args: MiddlewareCall['tx']['arguments']) {
    txCount += 1;
    middlewareCalls.push({
      hash: encode(new Uint8Array(32).fill(txCount), Encoding.TxHash),
      micro_time: Date.UTC(2026, 11, 1) + txCount * 60_000,
      tx: { function: fn, caller_id: callerId, arguments: args },
    });
  }

  // update_inviters: each of the buyer's four nearest inviters earns a share of the sale.
  function creditInviters(buyer: string, value: bigint) {
    let invitee = buyer;
    FEE_PERCENTAGES.every((percentage) => {
      const inviter = affiliationTree.get(invitee);
      if (!inviter) return false;
      rewards.set(inviter, (rewards.get(inviter) ?? 0n) + (value * percentage) / FEE_PRECISION);
      invitee = inviter;
      return true;
    });
  }

  // update_unique_invitees: the direct inviter's progress toward four invitees who spent 10 AE.
  function countTowardThreshold(buyer: string, value: bigint) {
    const inviter = affiliationTree.get(buyer);
    if (!inviter) return;
    const state = uniqueInvitees.get(inviter) ?? { reached: new Set(), waiting: new Map() };
    if (state === 'ThresholdReached' || state.reached.has(buyer)) return;
    const spent = (state.waiting.get(buyer) ?? 0n) + value;
    if (spent < UNIQUE_INVITEE_SPEND) {
      state.waiting.set(buyer, spent);
    } else if (state.reached.size >= UNIQUE_INVITEE_COUNT - 1) {
      uniqueInvitees.set(inviter, 'ThresholdReached');
      return;
    } else {
      state.reached.add(buyer);
      state.waiting.delete(buyer);
    }
    uniqueInvitees.set(inviter, state);
  }

  /** The bctsl-sdk `AffiliationTreasury` model, as `initCommunityFactory` hands it out. */
  const model = {
    async registerInvitationCode(invitees: string[], feeCover: bigint, amount: bigint) {
      const signer = await selectedAccount();
      await transact('register_invitation_code', signer, {
        value: (feeCover + amount) * BigInt(invitees.length),
        refuse() {
          if (feeCover < MINIMUM_REDEMPTION_FEE_COVER) throw aborted('MINIMUM_REDEMPTION_AND_FEE_NOT_MEET');
          if (invitees.some((invitee) => codes.has(invitee))) throw aborted('INVITATION_ALREADY_REGISTERED');
        },
        apply() {
          invitees.forEach((invitee) => {
            spend(invitee, feeCover);
            codes.set(invitee, { inviter: signer, amount, redeemed: false });
            invitationRows.push({
              inviter_address: signer, receiver_address: invitee, claimed: false,
            });
          });
          index(signer, 'register_invitation_code', [
            { type: 'list', value: invitees.map((value) => ({ type: 'address', value })) },
            { type: 'int', value: feeCover },
            { type: 'int', value: amount },
          ]);
        },
      });
    },

    async revokeInvitationCode(invitee: string) {
      const signer = await selectedAccount();
      await transact('revoke_invitation_code', signer, {
        refuse() {
          const code = codes.get(invitee);
          if (!code) throw aborted('INVITATION_NOT_REGISTERED');
          if (code.redeemed) throw aborted('ALREADY_REDEEMED');
          if (code.inviter !== signer) throw aborted('CALLER_NOT_INVITER');
        },
        apply() {
          spend(signer, codes.get(invitee)!.amount);
          codes.delete(invitee);
          index(signer, 'revoke_invitation_code', [{ type: 'address', value: invitee }]);
        },
      });
    },

    async getInvitationCode(invitee: string) {
      const code = codes.get(invitee);
      if (!code) throw missingKey();
      return decoded(
        'get_invitation_code',
        [code.inviter, code.amount, code.redeemed],
        { tuple: ['address', 'int', 'bool'] },
      );
    },

    /** Signed by the invite's own account, which only the link's secret controls. */
    async redeemInvitationCode(secret: Encoded.AccountSecretKey, invitee: string) {
      const inviteAccount = new MemoryAccount(secret).address;
      await transact('redeem_invitation_code', inviteAccount, {
        refuse() {
          const code = codes.get(inviteAccount);
          if (!code) throw aborted('INVITATION_NOT_REGISTERED');
          if (code.redeemed) throw aborted('ALREADY_REDEEMED');
          if (code.inviter === invitee) throw aborted('INVITER_EQUAL_INVITEE');
          if (affiliationTree.has(invitee)) throw aborted('INVITEE_ALREADY_REGISTERED');
        },
        apply() {
          const code = codes.get(inviteAccount)!;
          code.redeemed = true;
          spend(invitee, code.amount);
          affiliationTree.set(invitee, code.inviter);
          const row = invitationRows.find((sent) => sent.receiver_address === inviteAccount)!;
          Object.assign(row, {
            claimed: true,
            claimer_address: invitee,
            claimed_at: new Date(Date.UTC(2026, 11, 2)).toISOString(),
          });
        },
      });
    },

    async getAccumulatedRewards(account: string) {
      await read(account);
      return decoded('get_accumulated_rewards', rewards.get(account) ?? 0n, 'int');
    },

    async getUniqueInvitee(account: string) {
      await read(account);
      const state = uniqueInvitees.get(account);
      if (!state) throw missingKey();
      return decoded(
        'get_unique_invitee',
        state === 'ThresholdReached'
          ? { ThresholdReached: [] }
          : { WaitingForInvitations: [state.reached, state.waiting] },
        typeOf('unique_invitees_state'),
      );
    },

    async withdraw() {
      const signer = await selectedAccount();
      await transact('withdraw', signer, {
        refuse() {
          if (uniqueInvitees.get(signer) !== 'ThresholdReached') {
            throw aborted('MINIMUM_ACCOUNTS_THRESHOLD_NOT_REACHED');
          }
        },
        apply() {
          spend(signer, rewards.get(signer) ?? 0n);
          rewards.set(signer, 0n);
        },
      });
    },
  } satisfies Pick<AffiliationTreasury, 'registerInvitationCode' | 'revokeInvitationCode'
    | 'getInvitationCode' | 'redeemInvitationCode' | 'getAccumulatedRewards' | 'getUniqueInvitee'
    | 'withdraw'>;

  return {
    model,
    /** Balances in aettos. */
    balances,
    /** Requests the wallet signed, in order. */
    signed,
    balanceOf,
    /** `invitee` joined through an invite from `inviter`. */
    joined(invitee: string, inviter: string) {
      affiliationTree.set(invitee, inviter);
    },
    /** `buyer` spent `value` aettos in a token sale (record_sale_transaction). */
    recordSale(buyer: string, value: bigint) {
      creditInviters(buyer, value);
      countTowardThreshold(buyer, value);
    },
    declineNextSignature() {
      declineNext = true;
    },
    /** Holds every signing request until `resume`; `requests` lists them as they arrive. */
    pauseWallet() {
      let resume!: () => void;
      const resumed = new Promise<void>((resolve) => { resume = resolve; });
      walletPaused = { requests: [], resume: resumed };
      const { requests } = walletPaused;
      return {
        requests,
        resume: () => {
          walletPaused = undefined;
          resume();
        },
      };
    },
    /** Holds reads about `account` until the returned function runs. */
    holdReadsAbout(account: string) {
      let release!: () => void;
      heldReads.set(account, new Promise<void>((resolve) => { release = resolve; }));
      return () => {
        heldReads.delete(account);
        release();
      };
    },
    /** What the middleware lists for `/v3/transactions?caller_id=<account>`. */
    middlewareCallsBy: (account: string) => middlewareCalls
      .filter(({ tx }) => tx.caller_id === account),
    /** What the backend lists for `/api/invitations?inviter=<account>`. */
    invitationRowsOf: (account: string) => invitationRows
      .filter((row) => row.inviter_address === account),
  };
}

export type FakeAffiliationTreasury = ReturnType<typeof createFakeAffiliationTreasury>;

const json = (body: unknown) => new Response(JSON.stringify(body), {
  headers: { 'Content-Type': 'application/json' },
});

/**
 * `fetch` for what the invite pages read: the factory and invitation rows from the backend, and
 * from the middleware the treasury calls and the account's token balances (none). Integers come
 * as the middleware writes them, bare JSON numbers. Any other request fails the test.
 */
export function invitationNetwork(treasury: FakeAffiliationTreasury) {
  return async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const { pathname, searchParams } = url;
    if (pathname === '/api/factory') return json({ address: 'ct_factory' });
    if (pathname === '/api/invitations') {
      return json({ items: treasury.invitationRowsOf(searchParams.get('inviter')!), meta: { totalPages: 1 } });
    }
    if (pathname === '/api/accounts/chain-names') return json({});
    if (pathname.endsWith('/v3/transactions')) {
      return middlewareResponse(
        { data: treasury.middlewareCallsBy(searchParams.get('caller_id')!), next: null },
        url.href,
      );
    }
    if (pathname.includes('/v2/aex9/account-balances/')) return json({ data: [], next: null });
    throw new Error(`Unexpected request ${url.href}`);
  };
}

export const aettos = (ae: string) => {
  const [whole, fraction = ''] = ae.split('.');
  return BigInt(whole) * AE + BigInt(fraction.padEnd(18, '0'));
};
