import { type AeSdkBase, Contract, Tag } from '@aeternity/aepp-sdk';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { estimateLaunchFee } from '../estimateLaunchFee';
import { launchQuote } from '../../utils/launchQuote';

const node = {};
const sdk = {
  getContext: () => ({ onNode: node, onAccount: { sign: vi.fn() } }),
} as unknown as AeSdkBase;
const quote = launchQuote('1', 'AE');
const simulate = () => estimateLaunchFee(sdk, 'ct_factory', 'WORDS', 'SH-DEMO', quote.tokenUnits, quote.sendUnits);

function mockCall(result: unknown) {
  const $call = vi.fn().mockResolvedValue({
    tx: {
      tag: Tag.ContractCallTx, gasPrice: '83931000000', fee: '15520520520000000', gasLimit: 5815060,
    },
    result,
  });
  const init = vi.spyOn(Contract, 'initialize').mockResolvedValue({ $call } as unknown as Awaited<ReturnType<typeof Contract.initialize>>);
  return { $call, init };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('unsigned launch fee estimate', () => {
  it('uses the current fee and gas consumed, without attaching the signer or charging unused gas', async () => {
    const { $call, init } = mockCall({ returnType: 'ok', gasUsed: 263740 });
    await expect(simulate()).resolves.toBe(37656482460000000n);
    expect(init).toHaveBeenCalledWith({ onNode: node, address: 'ct_factory', aci: expect.any(Array) });
    expect($call).toHaveBeenCalledWith(
      'create_community',
      ['WORDS', 'SH-DEMO', quote.tokenUnits.toString(), false, expect.any(Map)],
      { callStatic: true, amount: quote.sendUnits.toString() },
    );
  });

  it.each([null, { returnType: 'revert', gasUsed: 300 }, { returnType: 'ok', gasUsed: 0 }])(
    'rejects an incomplete or failed simulation rather than quoting zero',
    async (result) => {
      mockCall(result);
      await expect(simulate()).rejects.toThrow('Launch simulation unavailable');
    },
  );
});
