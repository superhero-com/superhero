import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { installIndexedDb } from '@/__tests__/helpers/browserStorage';
import {
  chatSetupStepAtom, nostrLinkAtom, nostrLinkAttemptAtom, nostrLinkStatusAtom,
} from '@/features/nostr-link/state';
import { ChatSetupCard } from '../components/ChatSetupCard';
import { useChatSetup } from '../hooks/useChatSetup';
import { saveChatKey } from '../identity/chat-key-store';
import { generateKeys } from '../nostr/crypto';

const mocks = vi.hoisted(() => ({ index: null as number | null }));
vi.mock('@/hooks', () => ({ useAccount: () => ({ activeAccount: 'ak_ext' }) }));
vi.mock('@/features/wallet/manifest-store', () => ({ indexForAddress: () => mocks.index }));

const { npub } = generateKeys();
const Panel = () => {
  const setup = useChatSetup();
  return (
    <>
      <output>{setup.state}</output>
      <ChatSetupCard setup={setup} />
    </>
  );
};
const show = (store = createStore()) => {
  render(<Provider store={store}><Panel /></Provider>);
  return store;
};
const state = (value: string) => (
  waitFor(() => expect(document.querySelector('output')).toHaveTextContent(value))
);
const save = () => saveChatKey({
  address: 'ak_ext', ncryptsec: 'ncryptsec1qqq', npub, origin: 'created', createdAt: 1,
});

beforeEach(() => {
  installIndexedDb();
  mocks.index = null;
});

describe('what a wallet still needs for chat', () => {
  it('offers to create or import only once the wallet is known to have no chat account', async () => {
    const store = show();
    await state('checking');
    expect(screen.queryByRole('button')).toBeNull();
    store.set(nostrLinkAtom, { address: 'ak_ext', npub: null });
    await state('new');
    fireEvent.click(screen.getByRole('button', { name: 'Create a chat account' }));
    expect(store.get(chatSetupStepAtom)).toBe('create');
  });

  it('never offers to create when the check failed', async () => {
    const store = createStore();
    store.set(nostrLinkStatusAtom, 'check-error');
    show(store);
    await state('failed');
    expect(screen.queryByRole('button', { name: 'Create a chat account' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(store.get(nostrLinkAttemptAtom)).toBe(1);
  });

  it('only imports when the wallet already has a chat account', async () => {
    const store = createStore();
    store.set(nostrLinkAtom, { address: 'ak_ext', npub });
    show(store);
    await state('import');
    expect(screen.getByText(/already has a chat account/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Create a chat account' })).toBeNull();
  });

  it('ignores what was found for another account', async () => {
    const store = createStore();
    store.set(nostrLinkAtom, { address: 'ak_other', npub: null });
    show(store);
    await state('checking');
  });

  it('is ready with the linked key saved here, and with a wallet on this device', async () => {
    await save();
    const store = createStore();
    store.set(nostrLinkAtom, { address: 'ak_ext', npub });
    show(store);
    await state('ready');
    store.set(nostrLinkAtom, { address: 'ak_ext', npub: null });
    await state('link');
  });

  it('leaves a wallet on this device alone', async () => {
    mocks.index = 0;
    show();
    await state('ready');
  });
});
