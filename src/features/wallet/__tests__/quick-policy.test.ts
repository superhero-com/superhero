// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  Tag, type Encoded, buildTx, decode, encode, Encoding, unpackTx,
} from '@aeternity/aepp-sdk';
import { Encoder } from '@aeternity/aepp-calldata';
import TIPPING from 'tipping-contract/generated/Tipping_v3.aci.json';
import { NETWORKS } from '@/config';
import LIKES from '../../social/utils/TimelineLikes.aci.json';
import { quickCost, type QuickIntent } from '../quick-policy';

const ME = 'ak_21SBPc3yHP7bpQDvD1KMKzZZEgLtSXpDsK97LTjVwjiskra6Ka';
const THEM = 'ak_11111111111111111111111111111111273Yts';
const MAIN = NETWORKS.ae_mainnet;
const TEST = NETWORKS.ae_uat;
const send = { kind: 'send', recipient: THEM, amount: '9007199254740993' } as const;
const like = { kind: 'like', postId: '42_v3' } as const;
const cost = (tx: Encoded.Transaction, intent: QuickIntent) => quickCost(tx, intent, ME, 'ae_mainnet');
const spend = (memo = '', amount: string = send.amount) => buildTx({
  tag: Tag.SpendTx,
  senderId: ME,
  recipientId: THEM,
  nonce: 3,
  amount,
  payload: encode(new TextEncoder().encode(memo), Encoding.Bytearray),
});
const call = (
  contractId: string,
  callData: Encoded.ContractBytearray,
  amount = 0,
  ttl = 40,
) => buildTx({
  tag: Tag.ContractCallTx,
  callerId: ME,
  contractId: contractId as Encoded.ContractAddress,
  nonce: 2,
  callData,
  ttl,
  amount,
  gasLimit: 7777,
  gasPrice: '100000000001',
});
const likes = new Encoder(LIKES);
const posts = new Encoder(TIPPING);
const likeData = likes.encode('TimelineLikes', 'like', [like.postId]);
const likeTx = call(MAIN.TIMELINE_LIKES_CONTRACT!, likeData);

describe('quick approval of native AE transfers', () => {
  it('adds the full fee without rounding the amount', () => {
    const tx = spend();
    expect(cost(tx, send)).toBe(BigInt(send.amount) + BigInt(unpackTx(tx, Tag.SpendTx).fee));
  });

  it('requires the original sender, resolved account, amount and empty payload', () => {
    const tx = spend();
    expect(quickCost(tx, send, THEM, 'ae_mainnet')).toBeNull();
    expect(quickCost(tx, send, ME, 'ae_local')).toBeNull();
    expect(cost(tx, { ...send, recipient: ME })).toBeNull();
    expect(cost(tx, { ...send, amount: '9007199254740992' })).toBeNull();
    expect(cost(spend('', '0'), { ...send, amount: '0' })).toBeNull();
    expect(cost(spend('TIP_PROFILE'), send)).toBeNull();
    expect(cost(tx, like)).toBeNull();
  });

  it.each(['TIP_PROFILE', 'TIP_POST:42_v3', `TIP_SHORT:ae_mainnet:${MAIN.CONTRACT_V3_ADDRESS}:abc-123`])('requires the exact tip memo %s', (payload) => {
    const tip = { ...send, kind: 'tip', payload } as const;
    const tx = spend(payload);
    expect(cost(tx, tip)).toBe(BigInt(send.amount) + BigInt(unpackTx(tx, Tag.SpendTx).fee));
    expect(cost(tx, { ...tip, recipient: ME })).toBeNull();
    expect(cost(tx, { ...tip, amount: '1' })).toBeNull();
    expect(cost(spend('TIP_POST:123_v3'), tip)).toBeNull();
    expect(cost(spend(), tip)).toBeNull();
  });

  it.each(['', 'not a tip', 'TIP_POST:', `TIP_SHORT:ae_uat:${TEST.CONTRACT_V3_ADDRESS}:abc`])('rejects unrecognized tip metadata %s even if it matches', (payload) => {
    expect(cost(spend(payload), { ...send, kind: 'tip', payload })).toBeNull();
  });
});

describe('quick approval of social contracts', () => {
  it.each(['like', 'unlike'] as const)('pins %s to the post and includes maximum gas', (kind) => {
    const data = likes.encode('TimelineLikes', kind, [like.postId]);
    const tx = call(MAIN.TIMELINE_LIKES_CONTRACT!, data);
    const { fee } = unpackTx(tx, Tag.ContractCallTx);
    expect(cost(tx, { ...like, kind })).toBe(BigInt(fee) + 7777n * 100000000001n);
    expect(cost(tx, { ...like, kind, postId: '43_v3' })).toBeNull();
    expect(cost(tx, { ...like, kind: kind === 'like' ? 'unlike' : 'like' })).toBeNull();
  });

  it('rejects a spoof, an attached transfer, missing expiry, changed network or changed account', () => {
    expect(cost(call(MAIN.CONTRACT_V3_ADDRESS, likeData), like)).toBeNull();
    expect(cost(call(MAIN.TIMELINE_LIKES_CONTRACT!, likeData, 1), like)).toBeNull();
    expect(cost(call(MAIN.TIMELINE_LIKES_CONTRACT!, likeData, 0, 0), like)).toBeNull();
    expect(quickCost(likeTx, like, ME, 'ae_uat')).toBeNull();
    expect(quickCost(likeTx, like, THEM, 'ae_mainnet')).toBeNull();
    expect(cost(likeTx, send)).toBeNull();
  });

  it('requires canonical calldata, including the complete argument list', () => {
    const extra = encode(new Uint8Array([...decode(likeData), 0]), Encoding.ContractBytearray);
    expect(cost(call(MAIN.TIMELINE_LIKES_CONTRACT!, extra), like)).toBeNull();
    const invalid = likes.encode('TimelineLikes', 'like', ['']);
    expect(cost(call(MAIN.TIMELINE_LIKES_CONTRACT!, invalid), { ...like, postId: '' })).toBeNull();
  });

  it.each([MAIN, TEST])('binds a post to the correct deployment and images on $NETWORK', (net) => {
    const intent = { kind: 'post', content: 'Hello #MUSIC', media: [`ipfs:superhero:images:bafy${'a'.repeat(55)}`] } as const;
    const data = posts.encode('Tipping', 'post_without_tip', [intent.content, intent.media]);
    const tx = call(net.CONTRACT_V3_ADDRESS, data, 0, 0);
    expect(quickCost(tx, intent, ME, net.NETWORK)).toBeGreaterThan(0n);
    expect(quickCost(tx, { ...intent, content: 'Changed' }, ME, net.NETWORK)).toBeNull();
    expect(quickCost(tx, { ...intent, media: [] }, ME, net.NETWORK)).toBeNull();
    expect(quickCost(tx, intent, ME, net === MAIN ? 'ae_uat' : 'ae_mainnet')).toBeNull();
  });

  it('a reply cannot silently change parent or masquerade as a post', () => {
    const reply = {
      kind: 'reply', content: 'Great!', postId: like.postId, media: [],
    } as const;
    const media = [`comment:${reply.postId}`];
    const data = posts.encode('Tipping', 'post_without_tip', [reply.content, media]);
    const tx = call(MAIN.CONTRACT_V3_ADDRESS, data);
    expect(cost(tx, reply)).toBeGreaterThan(0n);
    expect(cost(tx, { ...reply, postId: '123_v3' })).toBeNull();
    expect(cost(tx, { kind: 'post', content: reply.content, media })).toBeNull();
  });
});

it('fails closed for malformed, signed, sponsored and noncanonical transactions', () => {
  const signed = buildTx({ tag: Tag.SignedTx, encodedTx: likeTx, signatures: [] });
  const sponsored = buildTx({
    tag: Tag.PayingForTx, payerId: ME, nonce: 3, tx: signed,
  });
  expect(cost(signed, like)).toBeNull();
  expect(cost(sponsored, like)).toBeNull();
  expect(cost('tx_bad', like)).toBeNull();
  expect(cost(`${likeTx} `, like)).toBeNull();
  expect(cost(likeTx, undefined as unknown as QuickIntent)).toBeNull();
});
