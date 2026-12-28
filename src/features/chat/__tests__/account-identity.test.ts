import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { deriveLinkIdentity } from '@/features/nostr-link/identity-source';
import { lockRoomSession, unlockRoomSession } from '../session/room-session';

const mocks = vi.hoisted(() => ({
  index: vi.fn<() => number | null>(),
  load: vi.fn(async () => ({ version: 1 })),
  derive: vi.fn(),
}));
vi.mock('@/features/wallet/manifest-store', () => ({
  indexForAddress: mocks.index,
}));
vi.mock('@/features/wallet/vault-store', () => ({
  createIndexedDbVaultStore: () => ({ load: mocks.load }),
}));
vi.mock('@/features/wallet/nostr-key', () => ({
  deriveNostrIdentity: mocks.derive,
}));

beforeEach(() => {
  installIndexedDb();
  lockRoomSession();
  mocks.index.mockReset().mockReturnValue(null);
  mocks.load.mockClear();
  mocks.derive.mockReset();
});

describe('chat identity belongs to the selected wallet account', () => {
  it.each([
    ['chat unlock', unlockRoomSession],
    ['identity linking', deriveLinkIdentity],
  ])('%s does not open the vault on this device for an extension account', async (_, unlock) => {
    await expect(unlock('ak_external')).rejects.toThrow('no chat key on this device');
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.derive).not.toHaveBeenCalled();
  });

  it.each([
    ['chat unlock', unlockRoomSession],
    ['identity linking', deriveLinkIdentity],
  ])('%s uses the selected in-app account index', async (_, unlock) => {
    mocks.index.mockReturnValue(3);
    // Stop at the key boundary; only the account selection is under test.
    mocks.derive.mockRejectedValue(new Error('derivation reached'));
    await expect(unlock('ak_inline')).rejects.toThrow('derivation reached');
    expect(mocks.derive).toHaveBeenCalledWith({ version: 1 }, expect.any(Function), 3);
  });
});
