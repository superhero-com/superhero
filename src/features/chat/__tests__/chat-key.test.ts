import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { generateKeys } from '../nostr/crypto';
import { ChatKeyMissingError, resolveChatKey } from '../identity/chat-key';
import { ChatKeyError, decryptChatKey, encryptChatKey } from '../identity/chat-key-crypto';
import { mountChatPasswordPrompt } from '../identity/chat-key-prompt';
import { listChatKeys, loadChatKey, saveChatKey } from '../identity/chat-key-store';
import {
  buildRecoveryFile, parseRecovery, recoveryFileName,
} from '../identity/recovery-file';
import {
  isRoomSessionUnlocked, lockRoomSession, retainRoomSessionForAccount, unlockRoomSession,
} from '../session/room-session';

const mocks = vi.hoisted(() => ({
  index: null as number | null, load: vi.fn(async () => ({ version: 1 })), derive: vi.fn(),
}));
vi.mock('@/features/wallet/manifest-store', () => ({ indexForAddress: () => mocks.index }));
vi.mock('@/features/wallet/vault-store', () => ({
  createIndexedDbVaultStore: () => ({ load: mocks.load }),
}));
vi.mock('@/features/wallet/nostr-key', () => ({ deriveNostrIdentity: mocks.derive }));

const PASSWORD = 'pässword of this device';
const FILE_TEXT = {
  title: 'Superhero chat recovery file', hint: 'Keep it private.', wallet: 'Wallet', chat: 'Chat account',
};
const context = { kind: 'nostr-link' } as const;
const keys = generateKeys();
let ncryptsec: string;
const stored = (address = 'ak_ext') => ({
  address, ncryptsec, npub: keys.npub, origin: 'created' as const, createdAt: 5,
});

beforeEach(async () => {
  installIndexedDb();
  localStorage.clear();
  lockRoomSession();
  mocks.index = null;
  mocks.derive.mockReset();
  ncryptsec ??= await encryptChatKey(keys, PASSWORD);
});

describe('stored chat keys', () => {
  it('writes the encrypted key and public data only', async () => {
    await saveChatKey({ ...stored(), privateKey: keys.privateKey, nsec: keys.nsec } as never);
    const [record] = await listChatKeys();
    expect(record).toEqual(stored());
    const saved = JSON.stringify(record);
    expect(saved).not.toContain(keys.privateKey);
    expect(saved).not.toContain(keys.nsec);
    expect(saved).not.toContain(PASSWORD);
  });

  it('refuses a key that is not encrypted', async () => {
    await expect(saveChatKey({ ...stored(), ncryptsec: keys.nsec })).rejects.toThrow('encrypted');
    expect(await loadChatKey('ak_ext')).toBeNull();
  });

  it('reports a wrong password apart from a damaged key', async () => {
    await expect(decryptChatKey(ncryptsec, 'something else')).rejects.toMatchObject({ reason: 'wrong-password' });
    await expect(decryptChatKey(`${ncryptsec.slice(0, -1)}q`, PASSWORD)).rejects.toBeInstanceOf(ChatKeyError);
  });
});

describe('recovery file', () => {
  it('opens again with the password it was made with', async () => {
    const file = buildRecoveryFile({ address: 'ak_ext', npub: keys.npub, ncryptsec }, FILE_TEXT);
    expect(file.split('\n')).toContain(ncryptsec);
    expect(file).not.toContain(keys.nsec);
    const found = parseRecovery(file);
    expect(found).toEqual({ type: 'encrypted', ncryptsec });
    expect(await decryptChatKey(ncryptsec, PASSWORD)).toEqual(keys);
    expect(recoveryFileName(keys.npub)).toMatch(/^superhero-chat-[a-z0-9]{8}\.txt$/);
  });

  it('finds the key in any surrounding text, with any line endings', () => {
    expect(parseRecovery(`\uFEFFملف\r\n  key: ${ncryptsec}\r\nend`)).toEqual({ type: 'encrypted', ncryptsec });
    expect(parseRecovery(` ${keys.nsec}\n`)).toEqual({ type: 'plain', keys });
    expect(parseRecovery(keys.npub)).toBeNull();
    expect(parseRecovery('nsec1qqqq')).toBeNull();
  });

  it('opens the NIP-49 reference key', async () => {
    const reference = 'ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p';
    expect((await decryptChatKey(reference, 'nostr')).privateKey)
      .toBe('3501454135014541350145413501453fefb02227e449e57cf4d3a3ce05378683');
  });
});

describe('the chat key of an account', () => {
  it('asks for the password of a stored key when the wallet is elsewhere', async () => {
    await saveChatKey(stored());
    const unmount = mountChatPasswordPrompt((request) => {
      expect(request.key).toEqual(stored());
      request.resolve(keys);
    });
    await expect(resolveChatKey('ak_ext', { context })).resolves.toBe(keys);
    expect(mocks.derive).not.toHaveBeenCalled();
    unmount();
    await expect(resolveChatKey('ak_ext', { context })).rejects.toThrow('not ready');
  });

  it('says when the wallet has no key here', async () => {
    await saveChatKey(stored('ak_other'));
    await expect(unlockRoomSession('ak_ext')).rejects.toBeInstanceOf(ChatKeyMissingError);
  });

  it('derives the key of a wallet on this device, even next to a stored one', async () => {
    mocks.index = 2;
    mocks.derive.mockResolvedValue(keys);
    await saveChatKey(stored());
    await expect(resolveChatKey('ak_ext', { context })).resolves.toBe(keys);
    expect(mocks.derive).toHaveBeenCalledWith({ version: 1 }, expect.any(Function), 2);
  });

  it('clears an opened stored key on lock and on an account change', async () => {
    await saveChatKey(stored());
    const unmount = mountChatPasswordPrompt((request) => request.resolve(keys));
    await unlockRoomSession('ak_ext');
    expect(isRoomSessionUnlocked('ak_ext')).toBe(true);
    lockRoomSession();
    expect(isRoomSessionUnlocked('ak_ext')).toBe(false);
    await unlockRoomSession('ak_ext');
    retainRoomSessionForAccount('ak_other');
    expect(isRoomSessionUnlocked('ak_ext')).toBe(false);
    unmount();
  });

  it('drops a password entered after the account changed', async () => {
    await saveChatKey(stored());
    let answer!: () => void;
    const unmount = mountChatPasswordPrompt((request) => { answer = () => request.resolve(keys); });
    const pending = expect(unlockRoomSession('ak_ext')).rejects.toThrow('cancelled');
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    retainRoomSessionForAccount('ak_other');
    answer();
    await pending;
    expect(isRoomSessionUnlocked('ak_ext')).toBe(false);
    unmount();
  });
});
