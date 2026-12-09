import {
  describe, expect, it, vi,
} from 'vitest';
import { setupContractInstance } from '../tokenTradeContract';

const { initialize } = vi.hoisted(() => ({ initialize: vi.fn() }));
vi.mock('bctsl-sdk', () => ({ initAffiliationTokenGatingTokenSale: initialize }));

describe('token contract setup', () => {
  it('keeps concurrent sale setups paired with their own curve and captured account/node', async () => {
    let finishA!: (value: unknown) => void;
    const curveA = { instance: { id: 'curveA' } };
    const curveB = { instance: { id: 'curveB' } };
    const saleA = { address: 'ct_a', contract: { $options: {} }, bondingCurveContract: () => new Promise((resolve) => { finishA = resolve; }) };
    const saleB = { address: 'ct_b', contract: { $options: {} }, bondingCurveContract: async () => curveB };
    initialize.mockImplementation(async (_sdk, address) => (address === 'ct_a' ? saleA : saleB));
    const context = { onNode: { id: 'node' }, onAccount: { address: 'ak_a' } };
    const sdk = {
      address: 'ak_a', api: context.onNode, getContext: vi.fn(() => context), _resolveAccount: () => context.onAccount,
    } as any;
    const pendingA = setupContractInstance(sdk, { sale_address: 'ct_a' } as any, { forTrade: true });
    await vi.waitFor(() => expect(finishA).toBeDefined());
    const resultB = await setupContractInstance(sdk, { sale_address: 'ct_b' } as any, { forTrade: true });
    finishA(curveA);
    const resultA = await pendingA;
    expect(resultA).toEqual({ tokenSaleInstance: saleA, bondingCurveInstance: curveA.instance });
    expect(resultB).toEqual({ tokenSaleInstance: saleB, bondingCurveInstance: curveB.instance });
    expect(sdk.getContext).toHaveBeenCalledWith(context);
    expect(saleA.contract.$options).toEqual(context);
  });

  it('allows read-only setup when the visitor has no connected account', async () => {
    const sale = { contract: { $options: {} }, bondingCurveContract: async () => ({ instance: {} }) };
    initialize.mockResolvedValue(sale);
    const sdk = { get address() { throw new Error('No account'); } } as any;
    await expect(setupContractInstance(sdk, { sale_address: 'ct_a' } as any)).resolves.toMatchObject({ tokenSaleInstance: sale });
  });
});
