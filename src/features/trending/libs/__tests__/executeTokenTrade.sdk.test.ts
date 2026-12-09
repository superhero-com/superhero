// @vitest-environment node
import {
  Contract, encode, Encoding, Tag, unpackTx,
} from '@aeternity/aepp-sdk';
import { ContractByteArrayEncoder, TypeResolver } from '@aeternity/aepp-calldata';
import { expect, it, vi } from 'vitest';
import { sellWithMinimumReturn } from '../executeTokenTrade';

it.each([
  { minimumGasPrice: 1000000000n, contractBaseGas: 180000 },
  { minimumGasPrice: 2000000000n, contractBaseGas: 360000 },
])('keeps nonce safety with gas price $minimumGasPrice and base gas $contractBaseGas', async ({ minimumGasPrice, contractBaseGas }) => {
  // Public synthetic addresses only. The signing boundary is intercepted;
  // this regression test never creates a key or accesses a real node.
  const actor = encode(new Uint8Array(32).fill(1), Encoding.AccountAddress);
  const address = encode(new Uint8Array(32).fill(2), Encoding.ContractAddress);
  const top = encode(new Uint8Array(32).fill(3), Encoding.MicroBlockHash);
  const value = new ContractByteArrayEncoder().encodeWithType(22500000000000000n, new TypeResolver().resolveType('int'));
  const dryRuns: { nonce: number; top?: string }[] = [];
  const sign = vi.fn(async (tx: string) => {
    const prepared = unpackTx(tx as any, Tag.ContractCallTx);
    expect(prepared.nonce).toBe(5);
    expect(BigInt(prepared.gasPrice)).toBe(minimumGasPrice);
    // A fixed fee that fits one schedule must not hide a change to the next.
    expect(BigInt(prepared.fee)).toBeGreaterThanOrEqual(BigInt(contractBaseGas) * minimumGasPrice);
    expect(BigInt(prepared.fee)).toBeLessThan(BigInt(contractBaseGas + 100000) * minimumGasPrice);
    throw new Error('Captured signing boundary');
  });
  const node = {
    getTopHeader: vi.fn(async () => ({ hash: top })),
    getProtocolParameters: vi.fn(async () => ({
      currentProtocolVersion: 6,
      protocols: [{
        version: 6,
        minimumGasPrice,
        gasPerByte: 20,
        txBaseGas: {},
        contractTxBaseGas: [{ txType: 'ContractCallTx', abiVersion: 3, txBaseGas: contractBaseGas }],
        stateGasPerBlock: {},
      }],
    })),
    getNodeSettings: vi.fn(async () => ({
      minMinerGasPrice: minimumGasPrice, blockGasLimit: 6000000, maxAuthFunGas: 50000,
    })),
    getRecentGasPrices: vi.fn(async () => [{ minGasPrice: minimumGasPrice, utilization: 0 }]),
    getNetworkId: vi.fn(async () => 'ae_uat'),
    getAccountByPubkey: vi.fn(async () => ({ kind: 'basic', nonce: 2 })),
    getAccountByPubkeyAndHash: vi.fn(async (_actor: string, hash: string) => {
      expect(hash).toBe(top);
      return { kind: 'basic', nonce: 3 };
    }),
    // Another pending action has nonce 4; the sell must not reuse simulation nonce 4.
    getAccountNextNonce: vi.fn(async () => ({ nextNonce: 5 })),
    protectedDryRunTxs: vi.fn(async (body: any) => {
      const tx = unpackTx(body.txs[0].tx, Tag.ContractCallTx);
      dryRuns.push({ nonce: tx.nonce, top: body.top });
      return {
        results: [tx.nonce <= 3
          ? { result: 'error', reason: 'tx_nonce_already_used_for_account' }
          : {
            result: 'ok',
            callObj: {
              callerId: actor,
              callerNonce: tx.nonce,
              contractId: address,
              height: 10,
              gasPrice: Number(minimumGasPrice),
              gasUsed: 1000,
              log: [],
              returnType: 'ok',
              returnValue: value,
            },
          }],
      };
    }),
    postTransaction: vi.fn(() => { throw new Error('No broadcast allowed'); }),
  };
  const contract = new Contract({
    aci: [{
      contract: {
        name: 'Sale',
        kind: 'contract_main',
        typedefs: [],
        payable: false,
        functions: [
          {
            name: 'sell_return', arguments: [{ name: 'count', type: 'int' }], returns: 'int', payable: false, stateful: false,
          },
          {
            name: 'sell', arguments: [{ name: 'count', type: 'int' }, { name: 'minimum', type: 'int' }], returns: 'int', payable: false, stateful: true,
          },
        ],
      },
    }],
    onNode: node as any,
    onAccount: { address: actor, signTransaction: sign } as any,
    address,
    abiVersion: 3,
    gasLimit: 10000,
    amount: 0,
    ttl: 0,
  });
  await expect(contract.$call('sell_return', ['10000'], { callStatic: true })).rejects.toThrow('tx_nonce_already_used_for_account');
  expect(sign).not.toHaveBeenCalled();

  await expect(sellWithMinimumReturn({ contract, aeSdk: { address: actor, api: node } } as any, '10000', 0.0225, 1)).rejects.toThrow('Captured signing boundary');
  expect(dryRuns).toEqual([
    { nonce: 3, top: undefined },
    { nonce: 4, top },
    { nonce: 4, top },
  ]);
  expect(node.getAccountNextNonce).toHaveBeenCalledOnce();
  expect(node.getProtocolParameters).toHaveBeenCalledOnce();
  expect(node.getNodeSettings).toHaveBeenCalledOnce();
  expect(sign).toHaveBeenCalledOnce();
  expect(node.postTransaction).not.toHaveBeenCalled();
});
