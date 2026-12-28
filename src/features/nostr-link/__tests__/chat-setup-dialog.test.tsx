import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider, createStore } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { installIndexedDb } from '@/__tests__/helpers/browserStorage';
import { encryptChatKey } from '@/features/chat/identity/chat-key-crypto';
import { listChatKeys, type StoredChatKey } from '@/features/chat/identity/chat-key-store';
import { generateKeys } from '@/features/chat/nostr/crypto';
import { isRoomSessionUnlocked, lockRoomSession } from '@/features/chat/session/room-session';
import ChatSetupDialog, { type ChatSetupDialogProps } from '../ChatSetupDialog';
import { saveManifest } from '@/features/wallet/manifest-store';
import { nostrLinkAtom, nostrLinksAtom } from '../state';

const ADDRESS = 'ak_ext';
const PASSWORD = 'correct horse battery staple extra';
const mocks = vi.hoisted(() => ({
  sign: vi.fn(),
  link: vi.fn(),
  fetchLink: vi.fn<(address: string) => Promise<string | null>>(),
  owners: vi.fn(),
  download: vi.fn(),
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ signAddressLink: mocks.sign, isActiveAccount: () => true }),
}));
vi.mock('@/api/generated', () => ({ AccountsService: { resolveByNostr: mocks.owners } }));
vi.mock('../link-flow', () => ({
  fetchNostrLink: mocks.fetchLink, linkNostrIdentity: mocks.link,
}));
vi.mock('@/features/chat/identity/recovery-file', async (original) => ({
  ...await original<typeof import('@/features/chat/identity/recovery-file')>(),
  downloadRecoveryFile: mocks.download,
}));

const keys = generateKeys();
let ncryptsec: string;
const onClose = vi.fn();
const setup = (props: Partial<ChatSetupDialogProps> = {}) => {
  const store = createStore();
  render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <ChatSetupDialog
          address={ADDRESS}
          step="import"
          stored={null}
          linkedNpub={null}
          onStep={vi.fn()}
          onClose={onClose}
          {...props}
        />
      </QueryClientProvider>
    </Provider>,
  );
  return store;
};
const type = (label: string | RegExp, value: string) => (
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const importEncrypted = () => {
  type('Or paste your key', `Superhero\n${ncryptsec}\n`);
  type('Recovery file password', PASSWORD);
  click('Import');
};

beforeEach(async () => {
  installIndexedDb();
  lockRoomSession();
  localStorage.clear();
  mocks.fetchLink.mockResolvedValue(null);
  mocks.owners.mockResolvedValue([]);
  mocks.link.mockResolvedValue({ txHash: 'th_x' });
  ncryptsec ??= await encryptChatKey(keys, PASSWORD);
});

describe('creating a chat account', () => {
  it('asks the wallet to sign only after the recovery file is saved', async () => {
    const store = setup({ step: 'create' });
    type('New password', PASSWORD);
    type('Repeat password', PASSWORD);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
    click('Continue');

    const linkButton = await screen.findByRole('button', { name: 'Link to my wallet' });
    expect(linkButton).toBeDisabled();
    fireEvent.click(linkButton);
    expect(mocks.link).not.toHaveBeenCalled();
    expect(await listChatKeys()).toEqual([]);

    click('Download recovery file');
    const [npub, file] = mocks.download.mock.calls[0];
    expect(file).toContain(ADDRESS);
    expect(file).toMatch(/^ncryptsec1/m);
    expect(file).not.toContain('nsec1');
    expect(mocks.link).not.toHaveBeenCalled();

    click('Link to my wallet');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.link).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ address: ADDRESS, npub, signAddressLink: mocks.sign }),
    );
    expect(await listChatKeys()).toEqual([expect.objectContaining({ address: ADDRESS, npub, origin: 'created' })]);
    expect(isRoomSessionUnlocked(ADDRESS)).toBe(true);
    expect(store.get(nostrLinkAtom)).toEqual({ address: ADDRESS, npub });
  });

  it('refuses a weak or mistyped password', async () => {
    setup({ step: 'create' });
    type('New password', 'password1');
    type('Repeat password', 'password1');
    expect(await screen.findByText('Too easy to guess. Add more random words.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    type('New password', PASSWORD);
    expect(screen.getByText('The passwords don’t match.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });
});

describe('importing a chat account', () => {
  it('links the key and keeps it encrypted', async () => {
    setup();
    importEncrypted();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.link).toHaveBeenCalledOnce();
    expect(await listChatKeys()).toEqual([
      expect.objectContaining({ ncryptsec, npub: keys.npub, origin: 'imported' }),
    ]);
  });

  it('does not sign again for the key this wallet already uses', async () => {
    mocks.fetchLink.mockResolvedValue(keys.npub);
    setup({ linkedNpub: keys.npub });
    importEncrypted();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.link).not.toHaveBeenCalled();
    expect(await listChatKeys()).toHaveLength(1);
  });

  it.each([
    ['another key is linked', () => mocks.fetchLink.mockResolvedValue(generateKeys().npub), /different chat account/],
    ['the key has another wallet', () => mocks.owners.mockResolvedValue([
      { nostr_pubkey: keys.publicKey, address: 'ak_other', chain_name: null },
    ]), /linked to another wallet/],
    ['the link check fails', () => mocks.fetchLink.mockRejectedValue(new Error('offline')), /couldn’t check/],
    ['the owner check fails', () => mocks.owners.mockRejectedValue(new Error('offline')), /couldn’t check/],
    ['the wallet refuses', () => mocks.link.mockRejectedValue(new Error('Operation rejected by user')), /didn’t confirm/],
  ])('keeps nothing when %s', async (_, arrange, message) => {
    arrange();
    setup();
    importEncrypted();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(await listChatKeys()).toEqual([]);
    expect(isRoomSessionUnlocked(ADDRESS)).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('reports a wrong file password without asking the wallet', async () => {
    setup();
    type('Or paste your key', ncryptsec);
    type('Recovery file password', 'not the password');
    click('Import');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong password');
    expect(mocks.fetchLink).not.toHaveBeenCalled();
    expect(mocks.link).not.toHaveBeenCalled();
  });

  it('asks for a password for this device before keeping a plain key', async () => {
    setup();
    type('Or paste your key', keys.nsec);
    expect(document.body.innerHTML).not.toContain(keys.nsec);
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    type('New password', PASSWORD);
    type('Repeat password', PASSWORD);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled());
    click('Import');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [saved] = await listChatKeys();
    expect(saved).toMatchObject({ npub: keys.npub, ncryptsec: expect.stringMatching(/^ncryptsec1/) });
  });

  it('says when the text has no key', () => {
    setup();
    type('Or paste your key', keys.npub);
    expect(screen.getByRole('alert')).toHaveTextContent('no chat key');
  });
});

describe('importing from the accounts list', () => {
  const owner = (address: string) => mocks.owners.mockResolvedValue([
    { nostr_pubkey: keys.publicKey, address, chain_name: null },
  ]);
  const keepInBrowser = (address: string) => saveManifest({
    accounts: [{ index: 0, address, label: 'Account 1' }], activeAddress: address,
  });

  it('adds the key to the wallet it is linked to, without a signature', async () => {
    keepInBrowser(ADDRESS);
    owner('ak_other');
    mocks.fetchLink.mockImplementation(async (of) => (of === 'ak_other' ? keys.npub : null));
    const store = setup({ anyWallet: true });
    importEncrypted();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.link).not.toHaveBeenCalled();
    expect(await listChatKeys()).toEqual([expect.objectContaining({ address: 'ak_other', origin: 'imported' })]);
    expect(store.get(nostrLinksAtom)).toEqual({ ak_other: keys.npub });
    // The active account's chat stays as it was.
    expect(isRoomSessionUnlocked(ADDRESS)).toBe(false);
    expect(store.get(nostrLinkAtom)).toBeNull();
  });

  it('links a key without a wallet to the active one', async () => {
    setup({ anyWallet: true });
    importEncrypted();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.link).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ address: ADDRESS }));
    expect(await listChatKeys()).toEqual([expect.objectContaining({ address: ADDRESS })]);
  });

  it.each([
    ['it belongs to a wallet in this browser', () => { keepInBrowser('ak_mine'); owner('ak_mine'); }, /already in your list/],
    ['nothing is linked and the active wallet makes its own key', () => keepInBrowser(ADDRESS), /No wallet is linked/],
    ['nothing is linked and the active wallet has another key', () => mocks.fetchLink.mockResolvedValue(generateKeys().npub), /No wallet is linked/],
    ['the owner check fails', () => mocks.owners.mockRejectedValue(new Error('offline')), /couldn’t check/],
  ])('keeps nothing when %s', async (_, arrange, message) => {
    arrange();
    setup({ anyWallet: true });
    importEncrypted();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(await listChatKeys()).toEqual([]);
    expect(mocks.link).not.toHaveBeenCalled();
  });
});

it('links a key that was saved but never linked', async () => {
  const stored: StoredChatKey = {
    address: ADDRESS, ncryptsec, npub: keys.npub, origin: 'created', createdAt: 1,
  };
  setup({ step: 'link', stored });
  type('Password', PASSWORD);
  click('Link to my wallet');
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(mocks.link).toHaveBeenCalledOnce();
});
