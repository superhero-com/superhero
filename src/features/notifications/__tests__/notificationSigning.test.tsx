/**
 * Which accounts get asked to sign, and when. Only the wallet, the socket and the
 * server are faked, so signatures are real and verified as in the app.
 */
import { MemoryAccount } from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, renderHook, screen, waitFor,
} from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import TokenPriceAlerts from '@/features/trending/components/TokenPriceAlerts';
import { NotificationsProvider } from '../NotificationsContext';
import { useNotifications } from '../useNotifications';

const BASE = 'http://api.test';
// The SDK's signing rejects jsdom's Uint8Array realm.
const stubUint8Array = () => {
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
};
stubUint8Array();
const account = MemoryAccount.generate();
const { address } = account;
const { address: otherAddress } = MemoryAccount.generate();

const wallet = vi.hoisted(() => ({
  activeAccount: '',
  walletConnected: false,
  walletInfo: undefined as unknown,
  aeSdk: {} as unknown,
}));
const signMessage = vi.fn();
const connectWallet = vi.fn();
const addStaticAccount = vi.fn();
const socket = vi.hoisted(() => ({ connected: false }));

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({
    activeAccount: wallet.activeAccount, aeSdk: wallet.aeSdk, addStaticAccount, signMessage,
  }),
  useWalletConnect: () => ({
    connectWallet,
    connectingWallet: false,
    walletConnected: wallet.walletConnected,
    walletInfo: wallet.walletInfo,
  }),
}));
vi.mock('socket.io-client', () => ({
  io: () => Object.assign(socket, {
    on: () => {}, connect: () => {}, disconnect: () => {}, io: { on: () => {} },
  }),
}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));

/** Accepts only the last token it minted. */
const server = { token: null as string | null, minted: 0 };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function respond(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input).replace(`${BASE}/api/notifications`, '');
  if (path.endsWith('/challenge')) return json({ nonce: 'n' });
  if (path.endsWith('/feed/session')) {
    server.minted += 1;
    server.token = `minted-${server.minted}`;
    return json({ token: server.token, expiresAt: new Date(Date.now() + 7 * 864e5).toISOString() });
  }
  if (path.endsWith('/vapid-public-key')) return json({ publicKey: null });
  const { Authorization } = (init?.headers ?? {}) as Record<string, string>;
  if (!server.token || Authorization !== `Bearer ${server.token}`) return json({}, 401);
  return json(path.includes('unread-count') ? { count: 0 } : { items: [], nextCursor: null });
}

const settle = () => act(async () => {
  await new Promise((resolve) => { setTimeout(resolve, 20); });
});

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const useExtension = ({ connected }: { connected: boolean }) => {
  wallet.walletConnected = connected;
  wallet.walletInfo = { id: 'w', type: 'extension' };
  wallet.aeSdk = { _accounts: { current: { [address]: {} } } };
};

const priceAlerts = (client: QueryClient) => (
  <QueryClientProvider client={client}>
    <NotificationsProvider>
      <TokenPriceAlerts saleAddress="ct_sale" symbol="T" priceAe="1" />
    </NotificationsProvider>
  </QueryClientProvider>
);

const submitAlert = () => {
  fireEvent.change(screen.getByLabelText('priceAlerts.target'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'priceAlerts.set' }));
};

beforeEach(() => {
  stubUint8Array();
  Object.assign(wallet, {
    activeAccount: address, walletConnected: false, walletInfo: undefined, aeSdk: {},
  });
  Object.assign(server, { token: null, minted: 0 });
  socket.connected = false;
  signMessage.mockImplementation((message: string) => account.signMessage(message)
    .then((bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')));
  connectWallet.mockResolvedValue(address);
  addStaticAccount.mockImplementation((selected: string) => { wallet.activeAccount = selected; });
  vi.stubEnv('VITE_NOTIFICATIONS_API_URL', BASE);
  vi.stubGlobal('fetch', vi.fn(respond));
});

describe('extension login', () => {
  it('wakes a dormant wallet session before signing', async () => {
    useExtension({ connected: false });
    const { result } = renderHook(() => useNotifications());
    await act(async () => { await result.current.connect(); });

    expect(result.current.connected).toBe(true);
    expect(connectWallet).toHaveBeenCalledTimes(1);
    expect(connectWallet.mock.invocationCallOrder[0])
      .toBeLessThan(signMessage.mock.invocationCallOrder[0]);
  });
});

/** Both ways to ask for a signature; each returns how to re-render after a switch. */
const requests: Array<[string, () => () => void]> = [
  ['turning on notifications', () => {
    const { result, rerender } = renderHook(() => useNotifications());
    act(() => { result.current.connect(); });
    return rerender;
  }],
  ['setting a price alert', () => {
    const client = new QueryClient();
    const { rerender } = render(priceAlerts(client));
    submitAlert();
    return () => rerender(priceAlerts(client));
  }],
];

describe.each(requests)('an account switch while %s', (_name, request) => {
  const switchAccount = (rerender: () => void) => {
    wallet.activeAccount = otherAddress;
    rerender();
  };

  const expectNothingSigned = () => {
    expect(signMessage).not.toHaveBeenCalled();
    expect(wallet.activeAccount).toBe(otherAddress);
  };

  it('signs nothing when it lands before the challenge arrives', async () => {
    useExtension({ connected: true });
    const challenge = deferred<void>();
    vi.stubGlobal('fetch', vi.fn(async (...args: Parameters<typeof respond>) => {
      if (String(args[0]).endsWith('/challenge')) await challenge.promise;
      return respond(...args);
    }));
    const rerender = request();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/challenge'),
      expect.anything(),
    ));

    switchAccount(rerender);
    challenge.resolve();
    await settle();

    expectNothingSigned();
  });

  it('signs nothing when it lands while the wallet reconnects', async () => {
    useExtension({ connected: false });
    const reconnect = deferred<string>();
    connectWallet.mockReturnValue(reconnect.promise);
    const rerender = request();
    await waitFor(() => expect(connectWallet).toHaveBeenCalled());

    switchAccount(rerender);
    reconnect.resolve(address);
    await settle();

    expectNothingSigned();
  });
});
