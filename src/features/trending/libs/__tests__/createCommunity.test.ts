import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import { createCommunity } from '../createCommunity';

const {
  mockInitializeContractTyped,
  mockEstimateInitialBuyPriceAetto,
} = vi.hoisted(() => ({
  mockInitializeContractTyped: vi.fn(),
  mockEstimateInitialBuyPriceAetto: vi.fn(),
}));

vi.mock('@/libs/initializeContractTyped', () => ({
  initializeContractTyped: (...args: any[]) => mockInitializeContractTyped(...args),
}));

vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bctsl-sdk')>()),
  estimateInitialBuyPriceAetto: mockEstimateInitialBuyPriceAetto,
}));

describe('createCommunity', () => {
  const aeSdk = { id: 'sdk' } as any;
  let mockContract: any;

  beforeEach(() => {
    vi.clearAllMocks();

    mockContract = {
      fee_percentage: vi.fn().mockResolvedValue({ decodedResult: '5' }),
      fee_precision: vi.fn().mockResolvedValue({ decodedResult: '100' }),
      bonding_curve: vi.fn().mockResolvedValue({ decodedResult: 'ct_curve' }),
      create_community: vi.fn().mockResolvedValue({ hash: 'th_created' }),
    };

    mockInitializeContractTyped.mockResolvedValue(mockContract);
  });

  it('skips price estimation when no initial buy is requested', async () => {
    await expect(createCommunity(
      aeSdk,
      'words',
      {
        token: { name: 'NANCY' } as any,
        metaInfo: new Map([['website', 'https://example.com']]),
        initialBuyCount: 0,
      },
      undefined,
      'ct_factory' as any,
    )).resolves.toBe('th_created');

    expect(mockEstimateInitialBuyPriceAetto).not.toHaveBeenCalled();
    expect(mockContract.create_community).toHaveBeenCalledWith(
      'words',
      'NANCY',
      '0',
      false,
      expect.any(Map),
      {
        amount: '0',
        waitMined: false,
      },
    );
  });

  it('estimates the initial buy amount and forwards it to the factory contract', async () => {
    mockEstimateInitialBuyPriceAetto.mockResolvedValue('123456789');

    await createCommunity(
      aeSdk,
      'words',
      {
        token: { name: 'TREND' } as any,
        metaInfo: new Map([['twitter', '@trend']]),
        initialBuyCount: 5,
      },
      undefined,
      'ct_factory' as any,
    );

    expect(mockEstimateInitialBuyPriceAetto).toHaveBeenCalledWith(
      aeSdk,
      5,
      'ct_curve',
      undefined,
      0.05,
    );

    expect(mockContract.create_community).toHaveBeenCalledWith(
      'words',
      'TREND',
      '5000000000000000000',
      false,
      expect.any(Map),
      {
        amount: '123456789',
        waitMined: false,
      },
    );
  });
});
