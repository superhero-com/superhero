import type { ContextType } from 'react';
import { Buffer } from 'node:buffer';
import {
  Tag, unpackTx, type Encoded, type Node,
} from '@aeternity/aepp-sdk';
import BigNumber from 'bignumber.js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { initAffiliationTokenGatingTokenSale } from 'bctsl-sdk';
import { Provider as JotaiProvider, createStore } from 'jotai';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { openedModalsAtom } from '@/atoms/modalAtoms';
import { activeTradeOrdersAtom, slippageAtom, submittedTradeOperationsAtom } from '@/atoms/tokenTradeAtoms';
import ModalProvider from '@/components/ModalProvider';
import TransactionConfirmModal from '@/components/modals/TransactionConfirmModal';
import { CONFIG } from '@/config';
import { AeSdkContext } from '@/context/AeSdkProvider';
import {
  TransactionNotificationBanner, TransactionNotificationProvider,
} from '@/features/transaction-notification';
import { Decimal } from '@/libs/decimal';
import { buyPrice, sellReturn } from '@/__tests__/helpers/bondingCurveContract';
import { createFakeTokenSaleChain, type FakeTokenSaleChain } from '@/__tests__/helpers/fakeTokenSaleChain';
import { installTradeLocks } from '@/__tests__/helpers/mockTradeLocks';
import TokenTradeCard from '../TokenTradeCard';
import { TradeRecoverySync } from '../TradeRecoverySync';
import { formatTradeUnits } from '../../libs/exactTokenTradeQuote';
import type { TradeConfirmation } from '../../libs/submittedTokenOrder';
import { getPendingTradeTransaction } from '../../libs/tradeTransactionRecovery';

const sdkBoundary = vi.hoisted(() => ({ chain: undefined as FakeTokenSaleChain | undefined }));

vi.mock('bctsl-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('bctsl-sdk')>()),
  initAffiliationTokenGatingTokenSale: vi.fn(async (sdk: FakeTokenSaleChain['sdk']) => sdkBoundary.chain!.saleFor(sdk)),
}));
// Finding and connecting a wallet is its own feature; the card only asks whether it is underway.
vi.mock('@/hooks/useWalletConnect', () => ({ useWalletConnect: () => ({ connectingWallet: false }) }));

const ACCOUNT = 'ak_2a1j2Mk9YSmC1gioUq4PWRm3bsv887MbuRVwyv4KaUGoR1eiKi';
const SALE = 'ct_2PdKavD7m9TUDmZnBhMqVhKuwMT7xB6A6ezmnGaChFrnUF39CF';
const TOKEN = 'ct_YZJrj8QeW6LkeviP4kZBQ6n7UKnHEht1D2U3xkQRzMYLN5bsb';

/** AE or tokens as aettos. */
const aettos = (amount: number | string) => BigInt(new BigNumber(amount).shiftedBy(18).toFixed(0));
const amountOf = (value: bigint) => new BigNumber(value.toString()).shiftedBy(-18).toNumber();
const SUPPLY = aettos(5_000_000);

function market({ ae = aettos(100), tokens = 0n, supply = SUPPLY } = {}) {
  const chain = createFakeTokenSaleChain({
    account: ACCOUNT, token: TOKEN, sale: SALE, supply, ae, tokens,
  });
  sdkBoundary.chain = chain;
  return chain;
}

function openTradeCard(chain: FakeTokenSaleChain, {
  signedIn = true, slippage = 1, indexedSupply = chain.supply,
} = {}) {
  const store = createStore();
  store.set(slippageAtom, slippage);
  if (signedIn) store.set(activeAccountAtom, chain.account);
  const sdk = signedIn ? chain.sdk : { ...chain.sdk, _accounts: { current: {} } };
  const sdkContext = {
    aeSdk: sdk,
    staticAeSdk: sdk,
    sdkInitialized: true,
    activeAccount: signedIn ? chain.account : '',
    addStaticAccount: () => {},
  } as unknown as ContextType<typeof AeSdkContext>;
  const unitPrice = amountOf(buyPrice(chain.supply, aettos(1)));
  const token = {
    address: TOKEN,
    sale_address: SALE,
    name: 'TEST',
    symbol: 'TEST',
    decimals: 18,
    total_supply: indexedSupply.toString(),
    price: String(unitPrice),
    sell_price: String(unitPrice * 0.995),
  } as unknown as TokenDto;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const card = (tradeToken = token, context = sdkContext, open = true) => (
    <QueryClientProvider client={queryClient}>
      <JotaiProvider store={store}>
        <AeSdkContext.Provider value={context}>
          <TransactionNotificationProvider>
            <TransactionNotificationBanner />
            <TradeRecoverySync />
            {open && <TokenTradeCard token={tradeToken} />}
            <ModalProvider registry={{ 'transaction-confirm': TransactionConfirmModal }} />
          </TransactionNotificationProvider>
        </AeSdkContext.Provider>
      </JotaiProvider>
    </QueryClientProvider>
  );
  const { rerender, unmount } = render(card());
  return {
    store,
    unmount,
    connect: () => act(() => {
      store.set(activeAccountAtom, chain.account);
      rerender(card(token, {
        ...sdkContext, aeSdk: chain.sdk, staticAeSdk: chain.sdk, activeAccount: chain.account,
      } as unknown as ContextType<typeof AeSdkContext>));
    }),
    setOpen: (open: boolean) => rerender(card(token, sdkContext, open)),
    setToken: (next: Partial<TokenDto>) => rerender(card({ ...token, ...next })),
    setNetwork: (networkId: 'ae_mainnet' | 'ae_uat') => rerender(card(token, {
      ...sdkContext,
      activeNetwork: { ...sdkContext.activeNetwork, networkId },
    })),
  };
}

const payField = () => screen.getByRole('textbox', { name: 'You pay' });
const available = () => screen.getByText('Available');
const receiveField = () => screen.getByRole('textbox', { name: 'You receive Estimated' });

function enter(field: HTMLElement, value: string) {
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
}

/** The amount the card quotes in `field` once the sale is reachable. */
async function quoteIn(field: () => HTMLElement): Promise<string> {
  await waitFor(() => expect(field()).not.toHaveValue(''));
  return (field() as HTMLInputElement).value;
}

const confirmed = () => screen.findByText('Transaction confirmed');
const tradeScope = { networkId: CONFIG.NETWORK, account: ACCOUNT, saleAddress: SALE };

/** Holds the first receipt read until `release`, so the trade it settles stays pending. */
function holdFirstReceipt(chain: FakeTokenSaleChain) {
  const getReceipt = chain.sdk.api.getTransactionInfoByHash.bind(chain.sdk.api);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const read = vi.spyOn(chain.sdk.api, 'getTransactionInfoByHash').mockImplementationOnce(async (...args) => {
    await gate;
    return getReceipt(...args);
  });
  return { read, release };
}

async function submitTrade(side: 'Buy' | 'Sell') {
  const submit = screen.getByRole('button', { name: `${side} #TEST` });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

beforeEach(() => {
  installTradeLocks();
  localStorage.clear();
  // SDK Buffer values need the same typed array prototype as the test chain.
  vi.stubGlobal('Uint8Array', Object.getPrototypeOf(Buffer.prototype).constructor);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).startsWith(`${CONFIG.MIDDLEWARE_URL}/v2/aex9/account-balances/`)) {
      return Response.json({
        data: [{
          contract_id: CONFIG.DEX_WAE, amount: '0', decimals: 18, name: 'Wrapped AE', symbol: 'WAE',
        }],
        next: null,
      });
    }
    if (String(url).includes('/api/accounts/chain-names')) return Response.json({});
    return Response.json({}, { status: 404 });
  }));
});

describe('trading a token from its trade card', () => {
  it('buys what the AE typed pays for, fee included, and never charges more', async () => {
    const chain = market();
    openTradeCard(chain);

    enter(payField(), '10');
    const tokens = await quoteIn(receiveField);
    await submitTrade('Buy');
    await confirmed();

    const spent = aettos(100) - chain.ae;
    expect(chain.tokens).toBe(aettos(tokens));
    expect(spent <= aettos(10)).toBe(true);
    expect(spent >= aettos(9.9999)).toBe(true);
    // Signed with the sale the card quoted from, not one opened for the trade.
    expect(initAffiliationTokenGatingTokenSale).toHaveBeenCalledOnce();
  });

  it('charges what it quoted for a number of tokens', async () => {
    const chain = market();
    openTradeCard(chain);

    enter(receiveField(), '100000');
    const cost = await quoteIn(payField);
    await submitTrade('Buy');
    await confirmed();

    expect(chain.tokens).toBe(aettos(100000));
    expect(aettos(100) - chain.ae).toBe(aettos(cost));
    expect(screen.getByText(`-${Decimal.from(cost).prettify()} AE`)).toBeInTheDocument();
  });

  it('pays out what it quoted for selling a number of tokens, after an allowance', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));

    enter(payField(), '100000');
    const proceeds = await quoteIn(receiveField);
    await submitTrade('Sell');
    await confirmed();

    expect(chain.signed).toEqual(['create_allowance', 'sell']);
    expect(chain.tokens).toBe(aettos(1_900_000));
    expect(chain.ae - aettos(100)).toBe(aettos(proceeds));
    expect(screen.getByText(`+${Decimal.from(proceeds).prettify()} AE`)).toBeInTheDocument();
  });

  it('shows the most a buy can spend and the least a sell returns at the slippage set', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    openTradeCard(chain);
    const limit = (label: string) => screen.getByText(label).parentElement;

    enter(receiveField(), '100000');
    const cost = aettos(await quoteIn(payField));
    expect(limit('Maximum spend (plus network fee)'))
      .toHaveTextContent(`${formatTradeUnits((cost * 101n) / 100n)} AE`);

    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '100000');
    const proceeds = aettos(await quoteIn(receiveField));
    expect(limit('Minimum you receive'))
      .toHaveTextContent(`${formatTradeUnits((proceeds * 99n + 99n) / 100n)} AE`);
  });

  it('asked for an AE amount, sells enough tokens to receive at least that', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));

    enter(receiveField(), '5');
    const tokens = await quoteIn(payField);
    await submitTrade('Sell');
    await confirmed();

    const received = chain.ae - aettos(100);
    expect(aettos(2_000_000) - chain.tokens).toBe(aettos(tokens));
    expect(received >= aettos(5)).toBe(true);
    expect(received <= aettos(5.0001)).toBe(true);
  });

  it('honors zero slippage for a 100-token purchase at zero supply', async () => {
    const chain = market({ supply: 0n });
    openTradeCard(chain, { slippage: 0 });

    enter(receiveField(), '100');
    const cost = await quoteIn(payField);
    expect(aettos(cost)).toBe(buyPrice(0n, aettos(100)));
    const buy = screen.getByRole('button', { name: 'Buy #TEST' });
    await waitFor(() => expect(buy).toBeEnabled());
    fireEvent.click(buy);

    await confirmed();
    expect(aettos(100) - chain.ae).toBe(aettos(cost));
    expect(chain.tokens).toBe(aettos(100));
  });

  it('honors zero slippage when the exact sell return lies below the floating-point quote', async () => {
    const tokens = aettos(10_000_000);
    const chain = market({ supply: tokens, tokens });
    openTradeCard(chain, { slippage: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000000');
    const proceeds = await quoteIn(receiveField);
    expect(aettos(proceeds)).toBe(sellReturn(tokens, tokens));
    const sell = screen.getByRole('button', { name: 'Sell #TEST' });
    await waitFor(() => expect(sell).toBeEnabled());
    fireEvent.click(sell);

    await confirmed();
    expect(chain.ae - aettos(100)).toBe(aettos(proceeds));
    expect(chain.tokens).toBe(0n);
  });

  it('keeps the last decimal place of a manually entered AE attachment', async () => {
    const chain = market();
    const post = vi.spyOn(chain.sdk.api as Node, 'postTransaction');
    openTradeCard(chain, { slippage: 0 });

    enter(payField(), '0.999999999999999999');
    await quoteIn(receiveField);
    const buy = screen.getByRole('button', { name: 'Buy #TEST' });
    await waitFor(() => expect(buy).toBeEnabled());
    fireEvent.click(buy);

    await confirmed();
    expect(post).toHaveBeenCalledOnce();
    const [{ tx }] = post.mock.calls[0];
    const { encodedTx } = unpackTx(tx as Encoded.Transaction, Tag.SignedTx);
    expect(encodedTx.tag === Tag.ContractCallTx && String(encodedTx.amount)).toBe('999999999999999999');
  });

  it('enforces the exact token balance when the requested sell differs by one base unit', async () => {
    const balance = '100.000000000000000001';
    const chain = market({ tokens: aettos(balance) });
    openTradeCard(chain, { slippage: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '100.000000000000000002');
    await quoteIn(receiveField);
    expect(await screen.findByRole('button', { name: 'Insufficient available balance' })).toBeDisabled();
    expect(chain.signed).toEqual([]);

    enter(payField(), balance);
    fireEvent.click(screen.getByRole('button', { name: 'Sell #TEST' }));
    await confirmed();
    expect(chain.tokens).toBe(0n);
  });

  it('shows each step of a sell while the wallet is open', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '1000');
    await quoteIn(receiveField);

    const allowance = chain.holdNextSignature();
    await submitTrade('Sell');
    await allowance.requested;
    await screen.findByText('Approve token spending');
    const approving = screen.getByRole('button', { name: /Confirm in your wallet.*1\/2/ });
    expect(approving).toBeDisabled();
    fireEvent.click(approving);
    expect(chain.signed).toEqual(['create_allowance']);
    expect(payField()).toBeDisabled();

    const sale = chain.holdNextSignature();
    await act(async () => allowance.release());
    await sale.requested;
    await waitFor(() => expect(screen.getByRole('button', { name: /Confirm in your wallet.*2\/2/ })).toBeDisabled());

    await act(async () => sale.release());
    await confirmed();
    expect(screen.getByRole('button', { name: 'Enter an amount' })).toBeDisabled();
  });

  it('keeps a sell locked from its approval to the sell', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    const receipt = holdFirstReceipt(chain);
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    await submitTrade('Sell');

    let sale!: ReturnType<FakeTokenSaleChain['holdNextSignature']>;
    try {
      await waitFor(() => expect(receipt.read).toHaveBeenCalledOnce());
      sale = chain.holdNextSignature();
      expect(screen.getByRole('button', { name: /Waiting for the approval/ })).toBeDisabled();
      expect(payField()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Buy' })).toBeDisabled();
      enter(payField(), '5000');
      expect(payField()).toHaveValue('10000');
    } finally {
      receipt.release();
    }

    await sale.requested;
    expect(chain.signed).toEqual(['create_allowance', 'sell']);
    await act(async () => sale.release());
    await confirmed();
    expect(chain.tokens).toBe(aettos(1_990_000));
  });

  it.each(['pending', 'confirmed'] as const)('says the allowance stays when the card closes after the approval (approval %s)', async (approval) => {
    const chain = market({ tokens: aettos(2_000_000) });
    const post = vi.spyOn(chain.sdk.api as Node, 'postTransaction');
    const receipt = holdFirstReceipt(chain);
    const { setOpen } = openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    await submitTrade('Sell');

    await waitFor(() => expect(receipt.read).toHaveBeenCalledOnce());
    const sale = chain.holdNextSignature();
    if (approval === 'confirmed') {
      receipt.release();
      await sale.requested;
    }
    setOpen(false);
    receipt.release();
    await act(async () => sale.release());

    await screen.findByText('Allowance approved');
    expect(screen.getByText('Sell cancelled. The allowance stays for your next sell of TEST.')).toBeInTheDocument();
    expect(post).toHaveBeenCalledOnce();
    expect(chain.allowance).toBe(aettos(10_000));
    expect(chain.tokens).toBe(aettos(2_000_000));
  });

  it('keeps a slippage reserve, so a Max buy never needs more than the balance', async () => {
    const chain = market({ ae: aettos(5) });
    openTradeCard(chain);

    enter(payField(), '10');
    await quoteIn(receiveField);
    expect(screen.getByRole('button', { name: 'Insufficient available balance' })).toBeDisabled();

    fireEvent.click(await screen.findByRole('button', { name: 'Max' }));
    await submitTrade('Buy');
    await confirmed();

    // The reserve is all Max holds back.
    const spent = aettos(5) - chain.ae;
    expect(spent > aettos(4.5)).toBe(true);
  });

  it('refreshes the token balance once a buy settles', async () => {
    const chain = market();
    openTradeCard(chain);

    enter(receiveField(), '250000');
    await quoteIn(payField);
    await submitTrade('Buy');
    await confirmed();
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));

    expect(await screen.findByText(`${Decimal.from(250000).prettify()} #TEST`)).toBeInTheDocument();
  });

  it.each([
    ['Buy', '0 AE'],
    ['Sell', '0 #TEST'],
  ])('shows an empty balance on the %s side as 0 only once it is read', async (side, empty) => {
    const chain = market({ ae: 0n });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(chain.sdk, 'getBalance').mockImplementation(async () => { await gate; return '0'; });
    const readTokens = vi.spyOn(chain.tokenContract, 'balance')
      .mockImplementation(async () => { await gate; return { decodedResult: 0n } as any; });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: side }));
    await waitFor(() => expect(readTokens).toHaveBeenCalled());

    expect(available()).toHaveTextContent('Available —');
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();

    release();
    await waitFor(() => expect(available()).toHaveTextContent(`Available ${empty}`));
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
  });

  it('reads both balances again when it reopens after a buy settled', async () => {
    const chain = market();
    const { read, release } = holdFirstReceipt(chain);
    const { setOpen } = openTradeCard(chain);
    enter(receiveField(), '250000');
    await quoteIn(payField);
    await submitTrade('Buy');
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    setOpen(false);
    await act(async () => release());
    await confirmed();

    // Moved from another device, which this one is not told about.
    chain.ae = aettos(50);
    chain.tokens = aettos(100_000);
    setOpen(true);

    expect(available()).toHaveTextContent('Available —');
    // Less the 2% and 0.001 AE a buy holds back.
    await waitFor(() => expect(available()).toHaveTextContent(`Available ${Decimal.from('48.999').prettify()} AE`));
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    await waitFor(() => expect(available()).toHaveTextContent(`Available ${Decimal.from(100000).prettify()} #TEST`));
  });

  it('does not offer the tokens again after selling them all, while the new balance loads', async () => {
    const chain = market({ tokens: aettos(1000) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Max' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Max' }));
    await quoteIn(receiveField);

    const readTokens = chain.tokenContract.balance;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(chain.tokenContract, 'balance').mockImplementation(async (...args) => {
      if (chain.tokens === 0n) await gate;
      return readTokens(...args);
    });
    await submitTrade('Sell');
    await confirmed();

    expect(available()).toHaveTextContent('Available —');
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
    enter(payField(), '1000');
    await quoteIn(receiveField);
    expect(screen.getByRole('button', { name: 'Sell #TEST' })).toBeDisabled();

    release();
    await waitFor(() => expect(available()).toHaveTextContent('Available 0 #TEST'));
    expect(chain.signed).toEqual(['create_allowance', 'sell']);
  });

  it('ignores a balance read from before the buy that answers after it', async () => {
    const chain = market();
    let answer!: () => void;
    const early = new Promise((resolve) => { answer = () => resolve({ decodedResult: 0n }); });
    const read = vi.spyOn(chain.tokenContract, 'balance').mockReturnValueOnce(early as any);
    openTradeCard(chain);
    enter(receiveField(), '250000');
    await quoteIn(payField);
    await submitTrade('Buy');
    await confirmed();
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    const bought = `Available ${Decimal.from(250000).prettify()} #TEST`;
    await waitFor(() => expect(available()).toHaveTextContent(bought));

    await act(async () => answer());
    // React Query tells the card about a new answer in a later task.
    await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 50); }));
    expect(available()).toHaveTextContent(bought);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('shows the AE balance as unknown when it cannot be read after a trade, until it can', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const chain = market();
    openTradeCard(chain);
    await waitFor(() => expect(available()).toHaveTextContent(`Available ${Decimal.from('97.999').prettify()} AE`));
    enter(receiveField(), '250000');
    await quoteIn(payField);

    const read = vi.spyOn(chain.sdk, 'getBalance').mockRejectedValue(new Error('node timeout'));
    await submitTrade('Buy');
    await confirmed();
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(available()).toHaveTextContent('Available —');

    read.mockRestore();
    chain.ae = aettos(50);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await waitFor(() => expect(available()).toHaveTextContent(`Available ${Decimal.from('48.999').prettify()} AE`));
  });

  it('binds both delegated confirmation stages to the submitted sell across market updates', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    const { store, setToken } = openTradeCard(chain);
    // eslint-disable-next-line no-underscore-dangle
    const signer = chain.sdk._resolveAccount();
    const sign = signer.signTransaction.bind(signer);
    let modalId = 0;
    vi.spyOn(signer, 'signTransaction').mockImplementation(async (tx, options?: { tradeConfirmation: TradeConfirmation }) => {
      await new Promise<void>((resolve, reject) => {
        modalId += 1;
        store.set(openedModalsAtom, [{
          key: modalId,
          name: 'transaction-confirm',
          props: {
            tradeConfirmation: options?.tradeConfirmation,
            onConfirm: resolve,
            onCancel: () => reject(new Error('Transaction cancelled')),
          },
        }]);
      });
      return sign(tx);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(receiveField(), '5');
    const tokens = await quoteIn(payField);
    await submitTrade('Sell');

    const approval = within(await screen.findByRole('dialog'));
    expect(approval.getByText(`${tokens} #TEST`)).toBeInTheDocument();
    chain.othersTrade(aettos(200_000));
    setToken({ total_supply: chain.supply.toString() });
    expect(approval.getByText(`${tokens} #TEST`)).toBeInTheDocument();
    fireEvent.click(approval.getByRole('button', { name: 'Allow Use of Token' }));

    await screen.findByText('Minimum you receive');
    const sell = within(screen.getByRole('dialog'));
    expect(sell.getByText('4.95 AE')).toBeInTheDocument();
    expect(sell.getByText(`${tokens} #TEST`)).toBeInTheDocument();
    chain.othersTrade(aettos(100_000));
    setToken({ total_supply: chain.supply.toString() });
    expect(sell.getByText(`${tokens} #TEST`)).toBeInTheDocument();
    fireEvent.click(sell.getByRole('button', { name: 'Place Order' }));

    await confirmed();
    expect(chain.signed).toEqual(['create_allowance', 'sell']);
    expect(aettos(2_000_000) - chain.tokens).toBe(aettos(tokens));
  });

  it('asks for no signatures when a sell is already outside the quoted tolerance', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    chain.othersTrade(-aettos(400_000));

    await submitTrade('Sell');
    expect(await screen.findByRole('alert')).toHaveTextContent('price changed');
    expect(chain.signed).toEqual([]);
    // The rejection reads the supply again, so the next quote is from the moved market.
    await waitFor(() => expect(aettos((receiveField() as HTMLInputElement).value))
      .toBe(sellReturn(chain.supply, aettos(10_000))));
  });

  it('revalidates after approval and reuses the mined allowance on a same-size retry', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    const { setToken } = openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    const approval = chain.holdNextSignature();
    await submitTrade('Sell');
    await approval.requested;
    chain.othersTrade(-aettos(400_000));
    setToken({ total_supply: chain.supply.toString() });
    await act(async () => approval.release());

    expect(await screen.findByRole('alert')).toHaveTextContent('price changed');
    expect(chain.signed).toEqual(['create_allowance']);
    expect(payField()).toHaveValue('10000');
    await submitTrade('Sell');
    await confirmed();
    expect(chain.signed).toEqual(['create_allowance', 'sell']);
    expect(chain.tokens).toBe(aettos(1_990_000));
  });

  it.each(['create_allowance', 'sell'] as const)('keeps the draft retryable after the wallet rejects %s', async (entrypoint) => {
    const chain = market({ tokens: aettos(2_000_000) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    if (entrypoint === 'create_allowance') {
      chain.rejectSignatures('Rejected by user');
      await submitTrade('Sell');
    } else {
      const approval = chain.holdNextSignature();
      await submitTrade('Sell');
      await approval.requested;
      const sell = chain.holdNextSignature();
      await act(async () => approval.release());
      await sell.requested;
      chain.rejectSignatures('Rejected by user');
      await act(async () => sell.release());
    }
    expect(await screen.findByRole('alert')).toHaveTextContent('Rejected by user');
    expect(chain.signed.at(-1)).toBe(entrypoint);
    expect(getPendingTradeTransaction(tradeScope)).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Sell #TEST' })).toBeEnabled();
    expect(payField()).toHaveValue('10000');
    expect(chain.tokens).toBe(aettos(2_000_000));
  });

  it.each(['polling', 'receipt'] as const)('blocks duplicate buys after a %s failure and across remount', async (fault) => {
    const chain = market();
    chain.failTransactionAt(fault);
    const { store, unmount } = openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);
    await submitTrade('Buy');
    expect(await screen.findByRole('button', { name: 'Checking submitted transaction' })).toBeDisabled();
    const submitted = getPendingTradeTransaction(tradeScope);
    expect(submitted?.step).toBe('buy');
    expect(chain.tokens).toBe(aettos(100));

    await waitFor(() => expect(store.get(activeTradeOrdersAtom)).toEqual({}));
    unmount();
    const observeFailure = vi.spyOn(
      chain.sdk.api as Node,
      fault === 'polling' ? 'getTransactionByHash' : 'getTransactionInfoByHash',
    );
    const pending = openTradeCard(chain);
    expect(screen.getByRole('button', { name: 'Checking submitted transaction' })).toBeDisabled();
    await waitFor(() => expect(observeFailure).toHaveBeenCalledOnce());
    pending.unmount();
    chain.failTransactionAt(fault, false);
    openTradeCard(chain);
    await waitFor(() => expect(getPendingTradeTransaction(tradeScope)).toBeUndefined());
    expect(chain.signed).toEqual(['buy']);
    expect(chain.tokens).toBe(aettos(100));
    expect(screen.queryByText('Transaction confirmed')).not.toBeInTheDocument();
    expect(receiveField()).toHaveValue('');
  });

  it('confirms a settled trade after losing the broadcast acknowledgement', async () => {
    const chain = market();
    chain.failTransactionAt('broadcast');
    openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);
    await submitTrade('Buy');
    await confirmed();
    expect(chain.signed).toEqual(['buy']);
    expect(chain.tokens).toBe(aettos(100));
  });

  it('cancels a trade when the card closes before signing', async () => {
    const chain = market();
    const { setOpen } = openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);
    const getTop = chain.sdk.api.getTopHeader.bind(chain.sdk.api);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const top = vi.spyOn(chain.sdk.api, 'getTopHeader').mockImplementationOnce(async () => {
      await gate;
      return getTop();
    });

    await submitTrade('Buy');
    await waitFor(() => expect(top).toHaveBeenCalledOnce());
    setOpen(false);
    expect(screen.queryByText('Confirm in your wallet')).not.toBeInTheDocument();
    await act(async () => finish());

    setOpen(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Buy #TEST' })).toBeEnabled());
    expect(chain.signed).toEqual([]);
    expect(getPendingTradeTransaction(tradeScope)).toBeUndefined();
    expect(receiveField()).toHaveValue('100');
  });

  it.each([false, true])('cleans up when the card closes during signing (rejected: %s)', async (rejected) => {
    const chain = market();
    const post = vi.spyOn(chain.sdk.api as Node, 'postTransaction');
    const { setOpen } = openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);

    const signature = chain.holdNextSignature();
    await submitTrade('Buy');
    await signature.requested;
    setOpen(false);
    expect(screen.queryByText('Confirm in your wallet')).not.toBeInTheDocument();
    if (rejected) chain.rejectSignatures('Rejected by user');
    await act(async () => signature.release());

    setOpen(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Buy #TEST' })).toBeEnabled());
    expect(post).not.toHaveBeenCalled();
    expect(getPendingTradeTransaction(tradeScope)).toBeUndefined();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(receiveField()).toHaveValue('100');
  });

  it.each([
    ['10000', []],
    ['5000', ['change_allowance']],
    ['15000', ['change_allowance']],
  ])('leaves no allowance behind after closure and a %s-token retry', async (amount, extraApprovals) => {
    const chain = market({ tokens: aettos(2_000_000) });
    const getReceipt = chain.sdk.api.getTransactionInfoByHash.bind(chain.sdk.api);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const receipt = vi.spyOn(chain.sdk.api, 'getTransactionInfoByHash').mockImplementationOnce(async (...args) => {
      await gate;
      return getReceipt(...args);
    });
    const { setOpen } = openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    await submitTrade('Sell');
    try {
      await waitFor(() => expect(receipt).toHaveBeenCalledOnce());
      setOpen(false);
      setOpen(true);
      expect(screen.getByRole('button', { name: 'Checking submitted transaction' })).toBeDisabled();
    } finally {
      await act(async () => finish());
    }

    await screen.findByText('Allowance approved');
    expect(chain.signed).toEqual(['create_allowance']);
    expect(payField()).toHaveValue('10000');
    enter(payField(), amount);
    await submitTrade('Sell');
    await confirmed();
    expect(chain.signed).toEqual(['create_allowance', ...extraApprovals, 'sell']);
    expect(chain.tokens).toBe(aettos(2_000_000) - aettos(amount));
    expect(chain.allowance).toBe(0n);
  });

  it('allows a sell retry while a closed card still has an unresolved signature after approval', async () => {
    const startingTokens = aettos(2_000_000);
    const chain = market({ tokens: startingTokens });
    const sign = vi.spyOn(chain.tokenContract.$options.onAccount, 'signTransaction');
    const post = vi.spyOn(chain.sdk.api as Node, 'postTransaction');
    const { setOpen } = openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);

    const approval = chain.holdNextSignature();
    await submitTrade('Sell');
    await approval.requested;
    const originalSell = chain.holdNextSignature();
    await act(async () => approval.release());
    await originalSell.requested;
    expect(post).toHaveBeenCalledTimes(1);
    expect(getPendingTradeTransaction(tradeScope)).toBeUndefined();

    const retry = chain.holdNextSignature();
    try {
      setOpen(false);
      setOpen(true);
      await submitTrade('Sell');
      await waitFor(() => expect(sign).toHaveBeenCalledTimes(3));

      await act(async () => {
        originalSell.release();
        await sign.mock.results[1].value;
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(chain.tokens).toBe(startingTokens);
    } finally {
      originalSell.release();
      await act(async () => retry.release());
    }

    await confirmed();
    expect(chain.signed).toEqual(['create_allowance', 'sell', 'sell']);
    expect(post).toHaveBeenCalledTimes(2);
    expect(chain.tokens).toBe(startingTokens - aettos(10_000));
  });

  it('settles the original wallet trade silently after the active wallet changes', async () => {
    const chain = market();
    const getReceipt = chain.sdk.api.getTransactionInfoByHash.bind(chain.sdk.api);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const receipt = vi.spyOn(chain.sdk.api, 'getTransactionInfoByHash').mockImplementationOnce(async (...args) => {
      await gate;
      return getReceipt(...args);
    });
    const { store } = openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);
    await submitTrade('Buy');
    try {
      await waitFor(() => expect(receipt).toHaveBeenCalledOnce());
      act(() => store.set(activeAccountAtom, 'ak_other'));
    } finally {
      await act(async () => finish());
    }

    await waitFor(() => expect(store.get(submittedTradeOperationsAtom)).toEqual({}));
    expect(chain.tokens).toBe(aettos(100));
    expect(screen.queryByText('Transaction confirmed')).not.toBeInTheDocument();
  });

  it.each([false, true])('settles a submitted order after closing the card (reopened while mining: %s)', async (reopen) => {
    const chain = market();
    const getReceipt = chain.sdk.api.getTransactionInfoByHash.bind(chain.sdk.api);
    let finish: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const receipt = vi.spyOn(chain.sdk.api, 'getTransactionInfoByHash').mockImplementationOnce(async (...args) => {
      await gate;
      return getReceipt(...args);
    });
    const { setOpen } = openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);
    await submitTrade('Buy');
    try {
      await waitFor(() => expect(receipt).toHaveBeenCalledOnce());
      setOpen(false);
      if (reopen) {
        setOpen(true);
        expect(screen.getByRole('button', { name: 'Checking submitted transaction' })).toBeDisabled();
      }
    } finally {
      await act(async () => finish());
    }
    await confirmed();
    if (!reopen) setOpen(true);
    expect(receiveField()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Enter an amount' })).toBeDisabled();
    expect(chain.signed).toEqual(['buy']);
  });

  it.each([false, true])('preserves a newer draft through closed-card recovery (switched direction: %s)', async (switched) => {
    const chain = market();
    chain.failTransactionAt('broadcast');
    const getReceipt = chain.sdk.api.getTransactionInfoByHash.bind(chain.sdk.api);
    let finish: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    vi.spyOn(chain.sdk.api, 'getTransactionInfoByHash').mockImplementationOnce(async (...args) => {
      await gate;
      return getReceipt(...args);
    });
    const { setOpen } = openTradeCard(chain);
    enter(receiveField(), '100');
    await quoteIn(payField);
    await submitTrade('Buy');
    try {
      expect(await screen.findByRole('button', { name: 'Checking submitted transaction' })).toBeDisabled();
      if (switched) fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
      enter(switched ? payField() : receiveField(), '200');
      setOpen(false);
    } finally {
      await act(async () => finish());
    }
    await confirmed();
    setOpen(true);
    expect(switched ? payField() : receiveField()).toHaveValue('200');
    expect(chain.signed).toEqual(['buy']);
  });

  it('goes on to sell once an approval whose broadcast response was lost confirms', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    chain.failTransactionAt('broadcast');
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    await submitTrade('Sell');
    await confirmed();
    expect(chain.signed).toEqual(['create_allowance', 'sell']);
    expect(chain.tokens).toBe(aettos(1_990_000));
    expect(chain.allowance).toBe(0n);
    expect(payField()).toHaveValue('');
  });

  it('reports a sell as confirmed when settlement events are unavailable', async () => {
    const chain = market({ tokens: aettos(2_000_000) });
    chain.failTransactionAt('events');
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    await submitTrade('Sell');
    await confirmed();
    expect(chain.tokens).toBe(aettos(1_990_000));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('-10,000 TEST')).not.toBeInTheDocument();
    expect(payField()).toHaveValue('');
  });

  it.each(['token', 'account', 'network'] as const)('clears a failed sell when the %s changes', async (change) => {
    const chain = market({ tokens: aettos(2_000_000) });
    const { store, setNetwork, setToken } = openTradeCard(chain);
    chain.rejectSignatures('Rejected by user');
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '10000');
    await quoteIn(receiveField);
    await submitTrade('Sell');
    expect(await screen.findByRole('alert')).toHaveTextContent('Rejected by user');

    if (change === 'token') setToken({ sale_address: TOKEN });
    if (change === 'account') act(() => store.set(activeAccountAtom, 'ak_other'));
    if (change === 'network') setNetwork(CONFIG.NETWORK === 'ae_mainnet' ? 'ae_uat' : 'ae_mainnet');

    expect(screen.getByRole('button', { name: 'Buy', pressed: true })).toBeInTheDocument();
    expect(payField()).toHaveValue('');
    expect(receiveField()).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter an amount' })).toBeDisabled();
  });

  it.each(['AE', 'token'] as const)('recomputes a live %s-input quote from the chain without overwriting the input', async (input) => {
    const chain = market();
    const { setToken } = openTradeCard(chain);
    const edited = input === 'AE' ? payField : receiveField;
    const derived = input === 'AE' ? receiveField : payField;
    enter(edited(), '10');
    const first = await quoteIn(derived);
    chain.othersTrade(aettos(500_000));
    setToken({ total_supply: chain.supply.toString() });
    await waitFor(() => expect(derived()).not.toHaveValue(first));
    expect(edited()).toHaveValue('10');
  });

  it('quotes from the chain’s supply while the indexer’s lags behind it', async () => {
    const chain = market();
    const indexedSupply = chain.supply;
    chain.othersTrade(aettos(1_000_000));
    openTradeCard(chain, { indexedSupply });

    enter(receiveField(), '100000');
    await waitFor(() => expect(aettos((payField() as HTMLInputElement).value))
      .toBe(buyPrice(chain.supply, aettos(100_000))));
    const cost = (payField() as HTMLInputElement).value;
    await submitTrade('Buy');
    await confirmed();

    expect(chain.tokens).toBe(aettos(100_000));
    expect(aettos(100) - chain.ae).toBe(aettos(cost));
  });

  it('leaves the market untouched when the wallet declines, and the form usable', async () => {
    const chain = market();
    chain.rejectSignatures('Rejected by user');
    openTradeCard(chain);

    enter(payField(), '10');
    await quoteIn(receiveField);
    await submitTrade('Buy');

    expect(await screen.findByText('Transaction failed')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Rejected by user');
    expect([chain.ae, chain.tokens, chain.supply]).toEqual([aettos(100), 0n, SUPPLY]);
    await waitFor(() => expect(payField()).toBeEnabled());
    expect(payField()).toHaveValue('10');
  });

  describe('when other trades land while the wallet is open', () => {
    it('reverts a buy the market moved past the allowed slippage', async () => {
      const chain = market();
      openTradeCard(chain);
      enter(payField(), '10');
      await quoteIn(receiveField);

      const signature = chain.holdNextSignature();
      await submitTrade('Buy');
      await signature.requested;
      chain.othersTrade(aettos(2_000_000));
      signature.release();

      expect(await screen.findByText('Transaction failed')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('AE_AMOUNT_NOT_SUFFICIENT');
      expect([chain.ae, chain.tokens]).toEqual([aettos(100), 0n]);
    });

    it('lets a buy through within the allowed slippage, at the moved price', async () => {
      const chain = market();
      openTradeCard(chain);
      enter(payField(), '10');
      const tokens = await quoteIn(receiveField);

      const signature = chain.holdNextSignature();
      await submitTrade('Buy');
      await signature.requested;
      chain.othersTrade(aettos(1000));
      signature.release();
      await confirmed();

      const spent = aettos(100) - chain.ae;
      expect(chain.tokens).toBe(aettos(tokens));
      expect(spent > aettos(10) && spent <= aettos(10.1)).toBe(true);
      expect(screen.getByText(`-${Decimal.from(spent.toString()).div('1000000000000000000').prettify()} AE`)).toBeInTheDocument();
    });
  });

  it('asks a visitor to connect a wallet to trade', async () => {
    const chain = market();
    const { store } = openTradeCard(chain, { signedIn: false });

    enter(payField(), '10');
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));

    expect(store.get(openedModalsAtom)).toEqual([expect.objectContaining({ name: 'connect-wallet' })]);
    expect(chain.signed).toEqual([]);
  });

  it('keeps the visitor’s order when the wallet connects', async () => {
    const chain = market();
    const { connect } = openTradeCard(chain, { signedIn: false });
    enter(payField(), '10.05');
    const tokens = await quoteIn(receiveField);

    connect();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Buy #TEST' })).toBeEnabled());
    expect(payField()).toHaveValue('10.05');
    expect(receiveField()).toHaveValue(tokens);
    expect(chain.signed).toEqual([]);
  });

  it('keeps an exact sell quantity when the estimated AE field receives focus', async () => {
    const chain = market({ tokens: aettos(1) });
    openTradeCard(chain);
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    enter(payField(), '0.000001');
    const proceeds = await quoteIn(receiveField);

    fireEvent.focus(receiveField());

    expect(payField()).toHaveValue('0.000001');
    expect(receiveField()).toHaveValue(proceeds);
  });
});
