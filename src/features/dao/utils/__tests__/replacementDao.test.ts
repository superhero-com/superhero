import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { BytecodeMismatchError, NodeInvocationError } from '@aeternity/aepp-sdk';
import { daoErrorKey } from '../daoErrors';
import { canReplaceDao, ensureReplacement } from '../replacementDao';

const answers = {
  payable: true as boolean | undefined,
  isDao: async () => true,
  management: async (): Promise<string | undefined> => 'ct_management',
  record: async () => undefined as unknown,
  init: async () => {},
};
let fake: typeof answers;
let recordOptions: unknown;
let asked: string[];

vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  initDAO: async (_sdk: unknown, address: string) => {
    asked.push(address);
    await fake.init();
    return {
      contract: {
        is_dao: async () => ({ decodedResult: await fake.isDao() }),
        get_community_management: async () => ({ decodedResult: await fake.management() }),
        record_sale_transaction: async (_buyer: string, _price: number, options: unknown) => {
          recordOptions = options;
          return fake.record();
        },
      },
    };
  },
}));

const sdk = { api: { getAccountByPubkey: async () => ({ payable: fake.payable }) } } as any;
const current = {
  aeSdk: sdk,
  contract: { get_community_management: async () => ({ decodedResult: 'ct_management' }) },
} as any;
const check = () => canReplaceDao(current, 'ct_sale', 'ct_new');
const missingFunction = async () => { throw new BytecodeMismatchError('ACI'); };

beforeEach(() => {
  fake = { ...answers };
  asked = [];
});

describe('canReplaceDao', () => {
  it('accepts a DAO of the same community, asked only with a dry-run from the sale', async () => {
    expect(await check()).toBe(true);
    expect(recordOptions).toEqual({ callStatic: true, onAccount: { address: 'ak_sale' } });
  });

  it.each([
    ['is not a DAO', { isDao: missingFunction }],
    ['says it is not one', { isDao: async () => false }],
    ['manages another community', { management: async () => 'ct_other' }],
    ['refuses sales', { record: async () => { throw new NodeInvocationError('ONLY_OWNER'); } }],
    ['refuses plain AE transfers', { payable: false }],
    ['does not exist', { init: async () => { throw Object.assign(new Error('Contract not found'), { statusCode: 404 }); } }],
  ])('refuses a contract that %s', async (_name, change) => {
    Object.assign(fake, change);
    expect(await check()).toBe(false);
  });

  it('does not call a contract incompatible because the node could not be reached', async () => {
    fake.isDao = async () => { throw Object.assign(new Error('timeout'), { statusCode: 504 }); };
    await expect(check()).rejects.toThrow('timeout');
  });
});

describe('ensureReplacement', () => {
  const ensure = (subject: object) => ensureReplacement(current, 'ct_sale', { subject } as any)
    .then(() => undefined, daoErrorKey);

  it('asks the contract that the vote names', async () => {
    expect(await ensure({ ChangeDAO: ['ak_new'] })).toBeUndefined();
    expect(asked).toEqual(['ct_new']);
  });

  it('refuses one that can no longer take over, or that could not be asked', async () => {
    fake.management = async () => 'ct_other';
    expect(await ensure({ ChangeDAO: ['ak_new'] })).toBe('voting.create.errors.daoIncompatible');
    fake.isDao = async () => { throw Object.assign(new Error('timeout'), { statusCode: 504 }); };
    expect(await ensure({ ChangeDAO: ['ak_new'] })).toBe('voting.create.errors.daoCheckFailed');
  });

  it('has nothing to check for other votes', async () => {
    expect(await ensure({ AddModerator: ['ak_new'] })).toBeUndefined();
    expect(asked).toEqual([]);
  });
});
