import { AeSdkAepp, type AccountBase, type Node } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import {
  fetchUserTokenBalance, isSigningSaleCurrent, setupContractInstance, setupSigningSale,
} from '../tokenTradeContract';

const { initialize } = vi.hoisted(() => ({ initialize: vi.fn() }));
vi.mock('bctsl-sdk', () => ({ initAffiliationTokenGatingTokenSale: initialize }));

describe('token contract setup', () => {
  beforeEach(() => initialize.mockReset());

  it('keeps concurrent signing instances paired with the account and node captured before initialization', async () => {
    let finishA!: (value: unknown) => void;
    const saleA = { address: 'ct_a', contract: { $options: {} }, bondingCurveContract: vi.fn() };
    const saleB = { address: 'ct_b', contract: { $options: {} }, bondingCurveContract: vi.fn() };
    initialize.mockImplementation(async (_sdk, address) => (
      address === 'ct_a' ? new Promise((resolve) => { finishA = resolve; }) : saleB
    ));
    let account = { address: 'ak_a' };
    const node = { id: 'node' };
    const sdk = {
      api: node, _resolveAccount: () => account,
    } as any;
    const pendingA = setupSigningSale(sdk, 'ct_a');
    account = { address: 'ak_b' };
    await expect(setupSigningSale(sdk, 'ct_b')).resolves.toBe(saleB);
    finishA(saleA);
    await expect(pendingA).resolves.toBe(saleA);
    expect(saleA.contract.$options).toEqual({ onAccount: { address: 'ak_a' }, onNode: node });
    expect(saleB.contract.$options).toEqual({ onAccount: { address: 'ak_b' }, onNode: node });
    expect(saleA.bondingCurveContract).not.toHaveBeenCalled();
    expect(saleB.bondingCurveContract).not.toHaveBeenCalled();
  });

  it('allows read-only setup when the visitor has no connected account', async () => {
    const sale = {
      contract: { $options: {} }, bondingCurveContract: vi.fn(async () => ({ instance: {} })),
    };
    initialize.mockResolvedValue(sale);
    const sdk = { get address() { throw new Error('No account'); } } as any;
    await expect(setupContractInstance(sdk, { sale_address: 'ct_a' } as any)).resolves.toBe(sale);
    expect(sale.bondingCurveContract).not.toHaveBeenCalled();
  });

  it('reuses a compatible sale and isolates a replaced signer with the same address', async () => {
    const firstSigner = { address: 'ak_a' };
    let signer = firstSigner;
    const sdk = { api: {}, _resolveAccount: () => signer } as any;
    const contract = () => ({
      $options: { onAccount: undefined as typeof firstSigner | undefined },
    });
    const cached = { address: 'ct_a', aeSdk: sdk, contract: contract() };
    const replacement = { address: 'ct_a', aeSdk: sdk, contract: contract() };
    initialize.mockResolvedValueOnce(cached).mockResolvedValueOnce(replacement);
    const sale = await setupContractInstance(sdk, { sale_address: 'ct_a' } as any, 'ak_a');
    await expect(setupSigningSale(sdk, 'ct_a', sale)).resolves.toBe(cached);
    expect(initialize).toHaveBeenCalledOnce();

    signer = { address: 'ak_a' };
    await expect(setupSigningSale(sdk, 'ct_a', sale)).resolves.toBe(replacement);
    expect(cached.contract.$options.onAccount).toBe(firstSigner);
    expect(replacement.contract.$options.onAccount).toBe(signer);
  });

  it('uses the wallet connection to identify fresh RPC account wrappers', async () => {
    const sdk = new AeSdkAepp({ name: 'test' });
    const connection = () => ({} as NonNullable<AeSdkAepp['rpcClient']>);
    sdk.rpcClient = connection();
    vi.spyOn(sdk, 'api', 'get').mockReturnValue({} as Node);
    const resolveAccount = vi.spyOn(sdk, '_resolveAccount').mockImplementation(() => (
      { address: 'ak_a' } as unknown as AccountBase
    ));
    const cached = { address: 'ct_a', aeSdk: sdk, contract: { $options: {} } };
    const replacement = { ...cached, contract: { $options: {} } };
    initialize.mockResolvedValueOnce(cached).mockResolvedValueOnce(replacement);

    const sale = await setupSigningSale(sdk, 'ct_a');
    expect(isSigningSaleCurrent(sale)).toBe(true);
    await expect(setupSigningSale(sdk, 'ct_a', sale)).resolves.toBe(cached);
    expect(initialize).toHaveBeenCalledOnce();

    sdk.rpcClient = connection();
    expect(isSigningSaleCurrent(sale)).toBe(false);
    const rebound = await setupSigningSale(sdk, 'ct_a', sale);
    expect(rebound).toBe(replacement);
    resolveAccount.mockReturnValue({ address: 'ak_b' } as unknown as AccountBase);
    expect(isSigningSaleCurrent(rebound)).toBe(false);
  });
});

describe('fetchUserTokenBalance', () => {
  const token = { decimals: 18 } as unknown as TokenDto;
  const read = (balance: () => Promise<{ decodedResult?: bigint }>) => fetchUserTokenBalance({
    contract: { $options: {} }, tokenContractInstance: async () => ({ balance }),
  } as any, token, 'ak_a');

  it('reads an account that never held the token as 0', async () => {
    await expect(read(async () => ({ decodedResult: undefined }))).resolves.toBe('0');
    await expect(read(async () => ({ decodedResult: 1_500_000_000_000_000_000n }))).resolves.toBe('1.5');
  });

  it('reports a failed read instead of a 0', async () => {
    await expect(read(async () => { throw new Error('node timeout'); })).rejects.toThrow('node timeout');
  });
});
