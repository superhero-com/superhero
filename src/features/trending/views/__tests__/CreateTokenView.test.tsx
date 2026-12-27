import {
  act, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createStore, Provider } from 'jotai';
import { currencyRatesAtom, currencyRatesUpdatedAtAtom } from '@/atoms/currencyAtoms';
import BigNumber from 'bignumber.js';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { buyPrice } from '@/__tests__/helpers/bondingCurveContract';
import { createSigningSdk, requestSignature } from '@/__tests__/helpers/signingSdk';
import { Decimal } from '@/libs/decimal';
import CreateTokenView from '../CreateTokenView';

const DEPLOYER = 'ak_2X6puZgdPKcfjSVdUGs2bvsvkbsCLN8XbKQwSVtqLUBc3518bi';

/** AE or tokens as aettos. */
const aettos = (amount: number | string) => BigInt(new BigNumber(amount).shiftedBy(18).toFixed(0));

// The rules below are copied from what the factory endpoint actually serves.
const COLLECTIONS = {
  [`WORDS-${DEPLOYER}`]: {
    id: `WORDS-${DEPLOYER}`,
    name: 'WORDS',
    allowed_name_length: '20',
    allowed_name_chars: [
      { SingleChar: [45] },
      { CharRangeFromTo: [48, 57] },
      { CharRangeFromTo: [65, 90] },
    ],
    description: 'Allowed: A–Z, 0–9, and -',
  },
  [`CHINESE-${DEPLOYER}`]: {
    id: `CHINESE-${DEPLOYER}`,
    name: 'CHINESE',
    allowed_name_length: '20',
    allowed_name_chars: [
      { SingleChar: [45] },
      { CharRangeFromTo: [19968, 40959] },
    ],
    description: '允许：汉字和 -',
  },
  [`RUSSIAN-${DEPLOYER}`]: {
    id: `RUSSIAN-${DEPLOYER}`,
    name: 'RUSSIAN',
    allowed_name_length: '20',
    allowed_name_chars: [
      { SingleChar: [45] },
      { SingleChar: [1025] },
      { CharRangeFromTo: [1040, 1071] },
    ],
    description: 'Разрешено: А–Я, Ё и -',
  },
};

const FACTORY_SCHEMA = { address: 'ct_factory', collections: COLLECTIONS };

const backendMocks = vi.hoisted(() => ({ getToken: vi.fn() }));

let activeAccount: string | undefined;
let wallet: ReturnType<typeof createSigningSdk>;

// The view re-runs its bootstrap effect whenever `loadFactorySchema` changes
// identity, so the hook's return value has to be as stable as the real one.
const factoryMocks = vi.hoisted(() => ({ value: null as any }));

vi.mock('@/api/backend', () => ({
  SuperheroApi: { getToken: (...args: any[]) => backendMocks.getToken(...args) },
}));

vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount,
    sdk: wallet.sdk,
    staticAeSdk: wallet.sdk,
    isActiveAccount: (address: string) => address === 'ak_active',
  }),
}));

vi.mock('@/hooks/useCommunityFactory', () => ({
  useCommunityFactory: () => factoryMocks.value,
}));

vi.mock('@/features/transaction-notification', () => ({
  TxPayloadType: { CreateToken: 'create-token' },
  useTransactionNotification: () => ({
    notifySubmitted: vi.fn(),
    notifyPending: vi.fn(),
    notifyPendingTx: vi.fn(),
    notifyError: vi.fn(),
  }),
}));

const estimateFee = vi.hoisted(() => vi.fn());
vi.mock('../../libs/estimateLaunchFee', () => ({
  launchMetadata: () => new Map(),
  estimateLaunchFee: (...args: unknown[]) => estimateFee(...args),
}));

vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">connect</button>,
}));

const createCommunityMock = vi.hoisted(() => vi.fn());
vi.mock('../../libs/createCommunity', () => ({
  createCommunity: (...args: any[]) => createCommunityMock(...args),
}));

function renderView(withRates = true) {
  const store = createStore();
  store.set(currencyRatesAtom, { usd: 0.003 });
  if (withRates) store.set(currencyRatesUpdatedAtAtom, Date.now());
  return render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <CreateTokenView />
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  );
}

/** Type into the name field and let the 400ms availability debounce elapse. */
async function typeName(value: string) {
  const input = await screen.findByLabelText('Hashtag');
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
  return input;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  sessionStorage.clear();
  activeAccount = 'ak_active';
  wallet = createSigningSdk('ak_active');
  backendMocks.getToken.mockReset();
  backendMocks.getToken.mockResolvedValue(null);
  estimateFee.mockReset().mockResolvedValue(aettos('0.0375'));
  createCommunityMock.mockReset();
  createCommunityMock.mockResolvedValue('th_hash');
  factoryMocks.value = {
    activeFactorySchema: FACTORY_SCHEMA,
    activeFactoryCollections: Object.values(COLLECTIONS),
    loadFactorySchema: vi.fn().mockResolvedValue(FACTORY_SCHEMA),
    getFactory: vi.fn().mockResolvedValue({ address: 'ct_factory' }),
  };
});

it('lets a visitor estimate and resume a launch without deploying on connection', async () => {
  activeAccount = undefined;
  const view = renderView();
  const name = await typeName('live-gigs');
  fireEvent.click(screen.getByRole('button', { name: '10 AE' }));
  fireEvent.submit(name.closest('form')!);
  expect(screen.getByRole('button', { name: 'connect' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Launch community' })).toBeNull();
  expect(screen.getByLabelText('Amount to spend (AE)')).toHaveValue('10');
  view.unmount();
  activeAccount = 'ak_active';
  renderView();
  expect(await screen.findByLabelText('Hashtag')).toHaveValue('LIVE-GIGS');
  expect(screen.getByLabelText('Amount to spend (AE)')).toHaveValue('10');
  expect(await screen.findByRole('button', { name: 'Launch community' })).toBeInTheDocument();
  expect(createCommunityMock).not.toHaveBeenCalled();
  expect(wallet.prompts).toEqual([]);
});

it('shows the sale before sharing and voting for both #MUSIC and a new hashtag', async () => {
  const { container } = renderView();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Launch your community.');
  expect(container.querySelector('.launch-cover p')).toHaveTextContent('For creators');
  const guide = screen.getByRole('list', { name: 'How a community starts' });
  expect([...guide.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
    'Start a community token sale', 'Share your first post', 'Vote on a project',
  ]);
  expect(guide).toHaveTextContent('Posting #MUSIC alone won’t reserve the token name.');
  expect(guide).toHaveTextContent('Token holders can vote to pay the band.');
  await typeName('live-gigs');
  expect(guide).toHaveTextContent('Posting #LIVE-GIGS alone won’t reserve the token name.');
  expect(guide).toHaveTextContent('Post your idea with #LIVE-GIGS');
  expect(guide).toHaveTextContent('community fund');
  expect(guide).not.toHaveTextContent('#MUSIC');
});

describe('CreateTokenView language auto-detection', () => {
  it.each([
    ['BITCOIN', 'English'],
    ['北京', 'Chinese'],
    ['МОСКВА', 'Russian'],
  ])('labels %s as %s', async (name, expectedLabel) => {
    renderView();
    await typeName(name);

    expect(await screen.findByText(expectedLabel)).toBeInTheDocument();
    expect(screen.queryByText('Unsupported')).not.toBeInTheDocument();
  });

  it('uppercases typed input so a lowercase name still resolves', async () => {
    renderView();
    const input = await typeName('bitcoin');

    expect((input as HTMLInputElement).value).toBe('BITCOIN');
    expect(await screen.findByText('English')).toBeInTheDocument();
  });

  it('flags a name no collection accepts and blocks submission', async () => {
    renderView();
    await typeName('🚀ROCKET');

    expect(await screen.findByText('Unsupported')).toBeInTheDocument();
    expect(screen.getByText("These characters aren't supported yet")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Launch community' })).toBeDisabled();
    expect(backendMocks.getToken).not.toHaveBeenCalled();
  });

  it('flags a name that mixes scripts, since no single collection accepts it', async () => {
    renderView();
    await typeName('北京BEIJING');

    expect(await screen.findByText('Unsupported')).toBeInTheDocument();
  });

  it('shows the detected collection hint rather than the generic one', async () => {
    renderView();
    await typeName('北京');

    expect(await screen.findByText('允许：汉字和 -')).toBeInTheDocument();
  });

  it('checks availability once per settled name, not once per keystroke', async () => {
    renderView();
    const input = await screen.findByLabelText('Hashtag');

    // Separate acts, so each keystroke commits a render the way real typing does.
    const keystrokes = ['B', 'BI', 'BIT', 'BITC', 'BITCO', 'BITCOI', 'BITCOIN'];
    await keystrokes.reduce(
      (previous, value) => previous.then(() => act(async () => {
        fireEvent.change(input, { target: { value } });
        vi.advanceTimersByTime(50);
      })),
      Promise.resolve(),
    );
    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    await waitFor(() => {
      expect(backendMocks.getToken).toHaveBeenCalledTimes(1);
    });
    expect(backendMocks.getToken).toHaveBeenCalledWith(
      'BITCOIN',
    );
  });

  it('does not re-query the settled name when typing continues', async () => {
    renderView();
    const input = await typeName('BITCOIN');
    expect(backendMocks.getToken).toHaveBeenCalledTimes(1);

    // Still inside the debounce window, so the search term has not changed and
    // there is nothing new to ask the backend.
    await act(async () => {
      fireEvent.change(input, { target: { value: 'BITCOINX' } });
      vi.advanceTimersByTime(100);
    });

    expect(backendMocks.getToken).toHaveBeenCalledTimes(1);
  });

  it('does not judge a name by a later keystroke it has not caught up with', async () => {
    renderView();
    const input = await typeName('BITCOIN');
    await screen.findByText('English');

    // Append an unsupported character but stop short of the debounce window: the
    // status still describes "BITCOIN", so it must not claim the name is taken
    // or available under the newer, unsupported input either.
    await act(async () => {
      fireEvent.change(input, { target: { value: 'BITCOIN🚀' } });
      vi.advanceTimersByTime(100);
    });

    expect(backendMocks.getToken).toHaveBeenCalledTimes(1);
    expect(backendMocks.getToken).toHaveBeenCalledWith(
      'BITCOIN',
    );

    // Once the debounce catches up, the verdict applies to what is on screen.
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(await screen.findByText('Unsupported')).toBeInTheDocument();
    expect(backendMocks.getToken).toHaveBeenCalledTimes(1);
  });

  it('offers a picker for an ambiguous name and defaults it to English', async () => {
    renderView();
    // "-" is allowed by every collection, so this name is genuinely ambiguous.
    await typeName('--');

    const chip = await screen.findByRole('button', { expanded: false });
    expect(chip).toHaveTextContent('English');

    await act(async () => {
      fireEvent.click(chip);
    });

    expect(chip).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Chinese' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Chinese' }));
    });
    expect(await screen.findByRole('button', { expanded: false }))
      .toHaveTextContent('Chinese');
  });

  it('does not offer a picker when exactly one collection matches', async () => {
    renderView();
    await typeName('BITCOIN');

    const chip = await screen.findByText('English');
    expect(chip.closest('button')).toBeDisabled();
    expect(chip.closest('button')).not.toHaveAttribute('aria-expanded');
  });

  it('stays quiet while an IME composition is in flight', async () => {
    renderView();
    const input = await screen.findByLabelText('Hashtag');

    // Pinyin for 北京 — Latin text that belongs to no collection, but the user is
    // still mid-word, so flagging it as unsupported would be wrong.
    await act(async () => {
      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: 'beijing' } });
      vi.advanceTimersByTime(500);
    });

    expect(screen.queryByText('Unsupported')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.change(input, { target: { value: '北京' } });
      fireEvent.compositionEnd(input, { target: { value: '北京' } });
      vi.advanceTimersByTime(500);
    });

    expect(await screen.findByText('Chinese')).toBeInTheDocument();
  });

  it('deploys under the collection the name actually belongs to', async () => {
    renderView();
    const input = await typeName('BITCOIN');
    expect(await screen.findByText('English')).toBeInTheDocument();

    // Switch scripts and submit in the same tick, the way a paste or an IME
    // commit followed by Enter does. Nothing may deploy a Chinese name under
    // the English collection, whose rules would reject it on chain.
    await act(async () => {
      fireEvent.change(input, { target: { value: '北京' } });
      fireEvent.submit(input.closest('form')!);
    });

    expect(createCommunityMock).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(500); });
    await act(async () => { fireEvent.submit(input.closest('form')!); });
    await waitFor(() => {
      expect(createCommunityMock).toHaveBeenCalledTimes(1);
    });
    const [, collectionId, payload] = createCommunityMock.mock.calls[0];
    expect(payload.token.name).toBe('北京');
    expect(collectionId).toBe(COLLECTIONS[`CHINESE-${DEPLOYER}`].id);
  });

  it('deploys nothing when the wallet switches while the factory loads', async () => {
    factoryMocks.value.getFactory.mockImplementation(async () => {
      wallet.switchTo('ak_other');
      return { address: 'ct_factory' };
    });
    createCommunityMock.mockImplementation(async (sdk) => { await requestSignature(sdk); return 'th_hash'; });
    renderView();
    const input = await typeName('BITCOIN');
    expect(await screen.findByText('English')).toBeInTheDocument();

    await act(async () => { fireEvent.submit(input.closest('form')!); });

    expect(await screen.findByText(/Your wallet is using another account/)).toBeInTheDocument();
    expect(wallet.prompts).toEqual([]);
  });

  it('refuses to deploy a name no collection accepts', async () => {
    renderView();
    const input = await typeName('BITCOIN');

    await act(async () => {
      fireEvent.change(input, { target: { value: '🚀ROCKET' } });
      fireEvent.submit(input.closest('form')!);
    });

    expect(createCommunityMock).not.toHaveBeenCalled();
  });

  it('never shows a collection the typed name does not belong to', async () => {
    renderView();
    const input = await typeName('BITCOIN');
    expect(await screen.findByText('English')).toBeInTheDocument();

    // The chip must follow the input, not trail a render behind it.
    await act(async () => {
      fireEvent.change(input, { target: { value: '北京' } });
    });

    expect(screen.queryByText('English')).not.toBeInTheDocument();
    expect(screen.getByText('Chinese')).toBeInTheDocument();
  });

  it('reports a name that is already registered', async () => {
    backendMocks.getToken.mockResolvedValue({
      name: 'BITCOIN', address: 'ct_taken', holders_count: 3,
    });

    renderView();
    await typeName('BITCOIN');

    expect(await screen.findByText('Trading live')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Launch community' })).toBeNull();
    expect(screen.getByRole('link', { name: 'View community token sale' }))
      .toHaveAttribute('href', '/trends/tokens/BITCOIN?openTrade=1');
    expect(screen.queryByLabelText('Amount to spend (AE)')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Try another hashtag' }));
    expect(screen.getByLabelText('Hashtag')).toHaveValue('');
  });
});

describe('CreateTokenView initial buy', () => {
  it('quotes a positive editable default and keeps it when the active preset is clicked', async () => {
    renderView();
    const input = await typeName('#neon jams');
    expect(input).toHaveValue('NEON-JAMS');
    expect(screen.getByText('Available')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1 AE' }));
    expect(screen.getByLabelText('Amount to spend (AE)')).toHaveValue('1');
    expect(await screen.findByText('0.0375 AE')).toBeInTheDocument();
    expect(screen.getByText('≈ $0.000113')).toBeInTheDocument();
    expect(screen.getByText('1.0375 AE')).toBeInTheDocument();
    await act(async () => { fireEvent.submit(input.closest('form')!); });
    const { token, initialBuyCount } = createCommunityMock.mock.calls[0][2];
    expect(token.name).toBe('NEON-JAMS');
    expect(buyPrice(0n, aettos(initialBuyCount))).toBe(aettos(1));
  });

  it.each(['', '0', '0.0', '0,00', '-1'])('blocks an invalid first buy of "%s" in both units', async (value) => {
    renderView();
    const input = await typeName('NEON-JAMS');
    const checkRejected = async (label: string) => {
      const amount = screen.getByLabelText(label);
      fireEvent.change(amount, { target: { value } });
      expect(amount).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('button', { name: 'Launch community' })).toBeDisabled();
      await act(async () => { fireEvent.submit(input.closest('form')!); });
    };
    await checkRejected('Amount to spend (AE)');
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Tokens' }));
    await checkRejected('Tokens to buy');
    expect(createCommunityMock).not.toHaveBeenCalled();
  });

  it('does not show a previous estimate while the creator changes the buy', async () => {
    renderView();
    await typeName('NEON-JAMS');
    expect(await screen.findByText('1.0375 AE')).toBeInTheDocument();
    estimateFee.mockResolvedValue(aettos('0.04'));
    fireEvent.click(screen.getByRole('button', { name: '10 AE' }));
    expect(screen.queryByText('Estimated total')).not.toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(await screen.findByText('10.04 AE')).toBeInTheDocument();
    expect(estimateFee.mock.lastCall![3]).toBe('NEON-JAMS');
  });

  it('shows no total for a failed simulation and offers a retry', async () => {
    estimateFee.mockRejectedValue(new Error('offline'));
    renderView();
    await typeName('NEW-SHOW');
    await act(async () => { vi.advanceTimersByTime(1600); });
    const retryFee = await screen.findByRole('button', { name: 'Fee unavailable · Retry' });
    expect(screen.queryByText('Estimated total')).not.toBeInTheDocument();
    estimateFee.mockResolvedValue(aettos('0.04'));
    fireEvent.click(retryFee);
    expect(await screen.findByText('1.04 AE')).toBeInTheDocument();
  });

  it('does not use a persisted USD price as a live exchange rate', async () => {
    renderView(false);
    await typeName('NEW-SHOW');
    expect(await screen.findByText('1.0375 AE')).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    expect(screen.getAllByText('USD rate unavailable.')).toHaveLength(2);
  });

  it('does not mistake a failed name check for an available hashtag', async () => {
    backendMocks.getToken.mockRejectedValueOnce(new Error('offline'));
    renderView();
    await typeName('MUSIC');
    const launch = screen.getByRole('button', { name: 'Launch community' });
    expect(launch).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Available')).toBeInTheDocument();
    expect(launch).toBeEnabled();
  });

  it('keeps the launch count exact, including the final decimal', async () => {
    renderView();
    const name = await typeName('NEW-SHOW');
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Tokens' }));
    const amount = screen.getByLabelText('Tokens to buy');
    fireEvent.change(amount, { target: { value: '0.0000001' } });
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Launch community' })).toBeDisabled();
    const value = '1000000.000000000000000001';
    fireEvent.change(amount, { target: { value } });
    await act(async () => { fireEvent.submit(name.closest('form')!); });
    expect(createCommunityMock.mock.calls[0][2].initialBuyCount).toBe(value);
  });

  it('converts between modes without truncating the first buy budget', async () => {
    renderView();
    await typeName('NEW-SHOW');
    const amount = screen.getByLabelText('Amount to spend (AE)');
    fireEvent.change(amount, { target: { value: '1.23456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Tokens' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to AE' }));
    expect(amount).toHaveValue('1.23456789');
  });

  it('lets visitors explore supply without changing their first purchase', async () => {
    renderView();
    await typeName('NEW-SHOW');
    fireEvent.click(screen.getByRole('button', { name: '10 AE' }));
    fireEvent.click(screen.getByRole('button', { name: '$10' }));
    expect(screen.getByText('≈ $10.00')).toBeInTheDocument();
    const slider = screen.getByRole('slider', { name: 'Tokens in circulation' });
    fireEvent.click(screen.getByRole('button', { name: 'At launch' }));
    expect(slider).toHaveAttribute('aria-valuetext', '0');
    expect(slider).toHaveAttribute('max', '500000000');
    fireEvent.change(slider, { target: { value: '500000000' } });
    expect(slider).toHaveAttribute('aria-valuetext', '500,000,000');
    expect(screen.getByLabelText('Amount to spend (AE)')).toHaveValue('10');
    expect(createCommunityMock).not.toHaveBeenCalled();
  });

  it('pre-buys what the AE picked pays for, fee included, and shows that count', async () => {
    renderView();
    const input = await typeName('BITCOIN');
    expect(await screen.findByText('English')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '10 AE' }));
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });

    await waitFor(() => {
      expect(createCommunityMock).toHaveBeenCalledTimes(1);
    });
    const [, , { initialBuyCount }] = createCommunityMock.mock.calls[0];
    // The factory charges the new sale's price(count), taken at zero supply.
    const cost = buyPrice(0n, aettos(initialBuyCount));
    expect(cost <= aettos(10) && cost >= aettos(9.9999), `${cost} aettos for 10 AE`).toBe(true);
    expect(screen.getByText(Decimal.from(initialBuyCount).prettify())).toBeInTheDocument();
  });
});
