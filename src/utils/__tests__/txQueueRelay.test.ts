// @vitest-environment node
import {
  AccountMemory, buildTx, decode, Encoding, encode, rebuildUnpackedTx, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import {
  describe, expect, it, vi,
} from 'vitest';
import {
  createQueueChannel, postQueueMessage, readTransactionResponse,
  TX_QUEUE_RESULT_MESSAGE, validateTransactionResponse,
} from '../txQueueRelay';

const wallet = AccountMemory.generate();
const other = AccountMemory.generate();
const network = 'ae_uat';
const unsigned = buildTx({
  tag: Tag.SpendTx,
  senderId: wallet.address,
  recipientId: other.address,
  amount: 1,
  nonce: 1,
  payload: encode(new Uint8Array(), Encoding.Bytearray),
});
const check = (tx: string, inner = false) => validateTransactionResponse(tx, unsigned, wallet.address, network, inner);

describe('validated transaction response', () => {
  it('accepts the exact wallet signature and a refreshed nonce', async () => {
    const signed = await wallet.signTransaction(unsigned, { networkId: network });
    expect(check(signed)).toBe(signed);
    const refreshed = rebuildUnpackedTx({ ...unpackTx(unsigned, Tag.SpendTx), nonce: 2 });
    const changed = await wallet.signTransaction(refreshed, { networkId: network });
    expect(check(changed)).toBe(changed);
  });

  it.each(['amount', 'recipientId', 'senderId', 'fee', 'ttl', 'payload'] as const)('rejects a wallet-signed change to %s', async (field) => {
    const tx = unpackTx(unsigned, Tag.SpendTx);
    const changes = {
      amount: '2',
      recipientId: wallet.address,
      senderId: other.address,
      fee: String(BigInt(tx.fee) + 1n),
      ttl: 10,
      payload: encode(new Uint8Array([1]), Encoding.Bytearray),
    };
    const modified = rebuildUnpackedTx({ ...tx, [field]: changes[field] });
    const signed = await wallet.signTransaction(modified, { networkId: network });
    expect(() => check(signed)).toThrow(/does not match/);
  });

  it('rejects signatures by another account or for another network', async () => {
    const wrongSigner = await other.signTransaction(unsigned, { networkId: network });
    const wrongNetwork = await wallet.signTransaction(unsigned, { networkId: 'ae_mainnet' });
    expect(() => check(wrongSigner)).toThrow(/does not match/);
    expect(() => check(wrongNetwork)).toThrow(/does not match/);
  });

  it('keeps sponsored inner signatures in their own signing domain', async () => {
    const signed = await wallet.signTransaction(unsigned, { networkId: network, innerTx: true });
    expect(check(signed, true)).toBe(signed);
    expect(() => check(signed)).toThrow(/does not match/);
    const normal = await wallet.signTransaction(unsigned, { networkId: network });
    expect(() => check(normal, true)).toThrow(/does not match/);
  });

  it('accepts the SDK-compatible raw-byte signature format', async () => {
    const signature = await wallet.unsafeSign(new Uint8Array([
      ...new TextEncoder().encode(network), ...decode(unsigned),
    ]));
    const signed = buildTx({ tag: Tag.SignedTx, encodedTx: unsigned, signatures: [signature] });
    expect(check(signed)).toBe(signed);
  });

  it('rejects unsigned, malformed and multiple-signature wrappers', async () => {
    const signed = await wallet.signTransaction(unsigned, { networkId: network });
    const envelope = unpackTx(signed, Tag.SignedTx);
    const multiple = rebuildUnpackedTx({ ...envelope, signatures: [envelope.signatures[0], envelope.signatures[0]] });
    ['tx_bad', unsigned, multiple].forEach((value) => {
      expect(() => check(value)).toThrow(/does not match/);
    });
  });
});

describe('manual response and optional channel transport', () => {
  const response = {
    type: TX_QUEUE_RESULT_MESSAGE,
    id: 'request',
    networkId: network,
    status: 'completed',
    transaction: 'tx_fixture',
  };
  it('reads only bounded transaction-response envelopes', () => {
    expect(readTransactionResponse(JSON.stringify(response))).toEqual(response);
    expect(readTransactionResponse({ ...response, status: 'cancelled', transaction: undefined })).not.toBeNull();
    [null, '{}', 'not-json', { ...response, type: 'other' },
      { ...response, transaction: null }, { ...response, id: '' },
      JSON.stringify({ ...response, transaction: `tx_${'a'.repeat(1_000_000)}` })].forEach((value) => {
      expect(readTransactionResponse(value)).toBeNull();
    });
  });

  it('works when BroadcastChannel is absent or construction/posting throws', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(createQueueChannel('queue')).toBeNull();
    vi.stubGlobal('BroadcastChannel', class {
      constructor() { throw new Error('blocked'); }
    });
    expect(createQueueChannel('queue')).toBeNull();
    expect(() => postQueueMessage({ postMessage() { throw new Error('blocked'); } } as unknown as BroadcastChannel, response)).not.toThrow();
  });
});
