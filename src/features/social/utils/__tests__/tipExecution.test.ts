import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { encode, Encoding } from '@aeternity/aepp-sdk';
import { tipExecution } from '../tipExecution';

vi.mock('@/config', () => ({ CONFIG: { NETWORK: 'ae_uat', NODE_URL: 'https://node.example' } }));
const receipt = {
  network: 'ae_uat', txHash: 'th_tip', account: 'ak_sender', recipient: 'ak_creator', amount: '1500000000000000001', payload: 'TIP_POST:1_v3',
};
const spend = {
  type: 'SpendTx', sender_id: receipt.account, recipient_id: receipt.recipient, amount: receipt.amount, payload: encode(new TextEncoder().encode(receipt.payload), Encoding.Bytearray),
};
let current: any;
let info: any;
let reads: number;
let reorg: boolean;

beforeEach(() => {
  current = { block_height: 1, block_hash: 'mh_mined', tx: spend };
  info = {}; reads = 0; reorg = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    let value;
    if (url.includes('/status')) value = { network_id: 'ae_uat' };
    else if (url.includes('/info')) value = info;
    else { reads += 1; value = reorg && reads > 1 ? { ...current, block_height: -1, block_hash: 'none' } : current; }
    return { ok: true, status: 200, json: async () => value };
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('verified tip execution', () => {
  it('accepts a matching mined spend immediately without a confirmation-depth wait', async () => {
    expect(await tipExecution(receipt)).toBe('confirmed');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url).includes('int-as-string=true'))).toBe(true);
  });
  it('keeps a broadcast pending', async () => {
    current.block_height = -1; current.block_hash = 'none';
    expect(await tipExecution(receipt)).toBe('sent');
  });
  it.each(['recipient_id', 'sender_id', 'amount', 'payload'])('rejects a mined spend with mismatched %s', async (field) => {
    current.tx = { ...spend, [field]: 'wrong' };
    expect(await tipExecution(receipt)).toBe('failed');
  });
  it.each(['revert', 'error'])('rejects a mined generalized-account %s', async (returnType) => {
    current.tx = { type: 'GAMetaTx', tx: spend };
    info = { ga_info: { return_type: returnType } };
    expect(await tipExecution(receipt)).toBe('failed');
  });
  it('requires execution evidence for a generalized-account spend', async () => {
    current.tx = { type: 'GAMetaTx', tx: spend };
    expect(await tipExecution(receipt)).toBe('sent');
    info = { ga_info: { return_type: 'ok' } };
    expect(await tipExecution(receipt)).toBe('confirmed');
  });
  it('keeps a reorg pending and can recover on a later check', async () => {
    reorg = true;
    expect(await tipExecution(receipt)).toBe('sent');
    reorg = false;
    expect(await tipExecution(receipt)).toBe('confirmed');
  });
  it('does not treat a different network or unavailable node as success', async () => {
    await expect(tipExecution({ ...receipt, network: 'ae_mainnet' })).rejects.toThrow('Switch back');
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    await expect(tipExecution(receipt)).rejects.toThrow('offline');
  });
});
