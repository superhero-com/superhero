import { webcrypto } from 'node:crypto';
import {
  beforeEach, expect, it, vi,
} from 'vitest';
import {
  canonicalShortsRelease, shortsDigest, shortsAe, verifyShortsRelease,
} from '../shorts-release';
import vector from './shorts-release-vector.fixture.json';

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });

it('matches the API canonical golden vector independent of receipt field order', async () => {
  const input: Record<string, unknown> = Object.fromEntries(
    Object.entries(vector.release).reverse(),
  );
  input.previousArtifact = Object.fromEntries(
    Object.entries(vector.release.previousArtifact).reverse(),
  );
  input.transaction = 'receipt-metadata';
  expect(await shortsDigest(JSON.stringify(canonicalShortsRelease(input)))).toBe(vector.digest);
});

it.each(['compiler', 'sourceHash', 'bytecodeHash', 'aciHash'])('requires the predecessor %s identity', (field) => {
  const previousArtifact = { ...vector.release.previousArtifact } as Record<string, unknown>;
  delete previousArtifact[field];
  expect(() => canonicalShortsRelease({ ...vector.release, previousArtifact })).toThrow();
});

it('rejects remote HTTP, credentials, noncanonical endpoints and unbounded prices', () => {
  ['http://remote.invalid', 'https://u:p@node.invalid', 'https://node.invalid/', 'https://node.invalid/?secret=x', 'https://node.invalid/#x'].forEach((node) => {
    expect(() => canonicalShortsRelease({ ...vector.release, node })).toThrow();
  });
  ['0', '-1', '1e18', '01', (2n ** 256n).toString()].forEach((likeFeeAetto) => {
    expect(() => canonicalShortsRelease({ ...vector.release, likeFeeAetto })).toThrow();
  });
  expect(() => canonicalShortsRelease({ ...vector.release, previousContract: null })).toThrow();
});

it('formats integer aetto exactly without floating-point rounding', () => {
  expect(shortsAe('100000000000000001')).toBe('0.100000000000000001');
  expect(shortsAe('1000000000000000000')).toBe('1');
  expect(shortsAe('0')).toBe('0');
});

it.each(['ae_uat', 'ae_mainnet'] as const)('the %s API release works without a build hash and verifies its network, policy and interfaces', async (network) => {
  const aci = [
    {
      contract: {
        functions: [
          {
            name: 'like',
            payable: false,
            stateful: true,
            arguments: [{ type: 'string' }, { type: 'int' }],
          },
        ],
      },
    },
  ];
  const previousAci = [
    {
      contract: {
        functions: [{
          name: 'claim', payable: false, stateful: true, arguments: [],
        }],
      },
    },
  ];
  const release = {
    ...vector.release,
    schemaVersion: 2 as const,
    network,
    node: network === 'ae_mainnet' ? 'https://mainnet.aeternity.io' : vector.release.node,
    middleware: network === 'ae_mainnet' ? 'https://mainnet.aeternity.io/mdw' : vector.release.middleware,
    likeFeeAetto: '0',
    treasuryBps: 0,
    aciHash: await shortsDigest(JSON.stringify(aci)),
    previousArtifact: {
      ...vector.release.previousArtifact,
      aciHash: await shortsDigest(JSON.stringify(previousAci)),
    },
  };
  const trust = {
    network: release.network,
    node: release.node,
    middleware: release.middleware,
  };
  const policy = {
    version: '4',
    operator: release.operator,
    treasury: null,
    likeFeeAetto: '0',
    treasuryBps: 0,
    maxVideoBytes: 100000000,
    maxCommentBytes: 1120,
    maxCommentChars: 280,
    commentCooldown: 1,
    publishingEnabled: true,
    likesEnabled: true,
    commentsEnabled: true,
  };
  const config: import('../types').Config = {
    ...release,
    mode: 'hosted',
    visualModeration: true,
    ipfs: true,
    classification: 'moderated',
    analyticsSince: 0,
    creatorAccess: 'signed-session',
    topics: [],
    catalogPaging: true,
    followingPaging: true,
    studioPaging: true,
    release,
    aci,
    previousAci,
    likeFee: '0',
    policy,
  };
  await expect(verifyShortsRelease(config, trust)).resolves.toMatchObject({
    freeLikes: true,
    policy,
    previousAci,
  });
  await expect(verifyShortsRelease(config, { ...trust, network: network === 'ae_uat' ? 'ae_mainnet' : 'ae_uat' })).rejects.toThrow(/network/);
  await expect(verifyShortsRelease(config, { ...trust, node: 'https://unexpected.invalid' })).rejects.toThrow(/network/);
  await expect(verifyShortsRelease({ ...config, aci: previousAci }, trust)).rejects.toThrow(
    /interface/,
  );
  await expect(verifyShortsRelease({ ...config, previousAci: aci }, trust)).rejects.toThrow(
    /interface/,
  );
  await expect(
    verifyShortsRelease({ ...config, policy: { ...policy, maxVideoBytes: 0 } }, trust),
  ).rejects.toThrow(/limits/);
  await expect(verifyShortsRelease({ ...config, likeFee: '0.1' }, trust)).rejects.toThrow(
    /payment details/,
  );
});
