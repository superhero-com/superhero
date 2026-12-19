import { encode, Encoding } from '@aeternity/aepp-sdk';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import {
  beforeEach, describe, expect, it,
} from 'vitest';
import { daoErrorKey } from '../daoErrors';
import {
  checkSentVote, forgetSentVote, getSentVote, saveSentVote, SentVote,
} from '../sentVote';

const HASH = encode(new Uint8Array(32).fill(1), Encoding.TxHash);
const sent: SentVote = {
  networkId: 'ae_uat', account: 'ak_first', saleAddress: 'ct_sale', contractAddress: 'ct_dao', hash: HASH, nonce: 5, ttl: 120,
};

let height: number;
let accountNonce: number;
let receipt: { returnType: string; returnValue: string } | undefined;
let reachable: boolean;

const node = {
  getStatus: async () => {
    if (!reachable) throw new Error('node unreachable');
    return { networkId: 'ae_uat', syncing: false, topBlockHeight: height };
  },
  getTransactionByHash: async () => {
    if (!receipt) throw Object.assign(new Error('Transaction not found'), { statusCode: 404 });
    return { hash: HASH, blockHeight: 110, blockHash: 'mh_block' };
  },
  getTransactionInfoByHash: async () => ({
    callInfo: {
      ...receipt, callerId: 'ak_first', callerNonce: 5, contractId: 'ct_dao', height: 110, log: [],
    },
  }),
  getAccountByPubkeyAndHeight: async (id: string) => ({ id, nonce: accountNonce }),
} as any;

beforeEach(() => {
  height = 115;
  accountNonce = 4;
  receipt = undefined;
  reachable = true;
});

describe('checkSentVote', () => {
  const failureOf = async () => {
    const outcome = await checkSentVote(sent, node);
    return outcome.state === 'failed' ? daoErrorKey(outcome.error) : outcome.state;
  };

  it('waits while the vote is not mined, also past its expiry when the node cannot be reached', async () => {
    expect(await failureOf()).toBe('pending');
    reachable = false;
    height = 200;
    expect(await failureOf()).toBe('pending');
  });

  it('gives up only once the vote can no longer be mined', async () => {
    height = 122;
    expect(await failureOf()).toBe('pending');
    height = 123;
    expect(await failureOf()).toBe('voting.errors.expired');
  });

  it('says when another transaction took its place', async () => {
    accountNonce = 5;
    expect(await failureOf()).toBe('voting.errors.replaced');
  });

  it('says why the contract refused the vote', async () => {
    receipt = {
      returnType: 'revert',
      returnValue: new ContractByteArrayEncoder()
        .encodeWithType('ADD_VOTE_TOKEN_HOLDER_MISSMATCH', new TypeResolver().resolveType('string')),
    };
    expect(await failureOf()).toBe('voting.errors.notEnoughTokensToCreate');
  });

  it('still counts a vote as created when the answer of its DAO cannot be read', async () => {
    receipt = { returnType: 'ok', returnValue: 'cb_unreadable' };
    expect(await checkSentVote(sent, node)).toEqual({ state: 'created', vote: undefined });
  });
});

describe('the saved vote', () => {
  it('belongs to one account, sale and network', () => {
    saveSentVote(sent);

    expect(getSentVote(sent)).toEqual(sent);
    expect(getSentVote({ ...sent, account: 'ak_second' })).toBeUndefined();
    expect(getSentVote({ ...sent, saleAddress: 'ct_other' })).toBeUndefined();
    expect(getSentVote({ ...sent, networkId: 'ae_mainnet' })).toBeUndefined();
  });

  it('is only forgotten by its own hash', () => {
    saveSentVote(sent);
    forgetSentVote({ ...sent, hash: encode(new Uint8Array(32).fill(2), Encoding.TxHash) });
    expect(getSentVote(sent)).toEqual(sent);
    forgetSentVote(sent);
    expect(getSentVote(sent)).toBeUndefined();
  });
});
