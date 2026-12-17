import {
  AccountMemory, AeSdk, encode, Encoding, Node,
} from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider, useAtom } from 'jotai';
import { useEffect, useState, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import '@/i18n';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { activeAccountAtom } from '@/atoms/accountAtoms';
import { AeSdkContext } from '@/context/AeSdkProvider';
import TokenTradePanel from '@/features/trending/components/TokenTradePanel';
import { TradeRecoverySync } from '@/features/trending/components/TradeRecoverySync';
import { useTokenTrade } from '@/features/trending/hooks/useTokenTrade';
import {
  TransactionNotificationProvider, TxPayloadType, useTransactionNotification,
} from '@/features/transaction-notification';

const node = new Node(new URL('/fake-trade-node', window.location.origin).href, {
  retryCount: 0,
});
const accounts = [7, 8].map((byte) => new AccountMemory(
  encode(new Uint8Array(32).fill(byte), Encoding.AccountSecretKey),
));
const [primary, other] = accounts;
localStorage.setItem('account:activeAccount', JSON.stringify(primary.address));

const token = {
  address: encode(new Uint8Array(32).fill(2), Encoding.ContractAddress),
  sale_address: encode(new Uint8Array(32).fill(1), Encoding.ContractAddress),
  name: 'Example',
  symbol: 'EXAMPLE',
  total_supply: '100000000000000000000000',
  decimals: 18,
} as TokenDto;
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const sdk = new AeSdk({ accounts, nodes: [{ name: 'test', instance: node }] });
const wallet: ContextType<typeof AeSdkContext> = {
  staticAeSdk: sdk, activeNetwork: { networkId: 'ae_uat' },
} as ContextType<typeof AeSdkContext>;
let signRequest: { approve: () => void; reject: () => void } | undefined;
let onSignRequest: (pending: boolean) => void;
const sign = primary.signTransaction.bind(primary);
primary.signTransaction = async (...args) => {
  await new Promise<void>((resolve, reject) => {
    signRequest = { approve: resolve, reject: () => reject(new Error('Wallet rejected')) };
    onSignRequest(true);
  }).finally(() => {
    signRequest = undefined;
    onSignRequest(false);
  });
  return sign(...args);
};

const TradeCard = ({ close }: { close: () => void }) => {
  const trade = useTokenTrade({ token });
  return (
    <>
      <TokenTradePanel token={token} trade={trade} connected onClose={close} onConnect={() => {}} />
      <output data-testid="token-balance">{trade.userBalance}</output>
    </>
  );
};

const RecoveryPage = () => {
  const [opened, setOpened] = useState(true);
  const [awaitingSignature, setAwaitingSignature] = useState(false);
  const [activeAccount, selectAccount] = useAtom(activeAccountAtom);
  const [swapStarted, setSwapStarted] = useState(false);
  const [swapReplaced, setSwapReplaced] = useState(false);
  const [swapConfirmations, setSwapConfirmations] = useState(0);
  const { notificationState, notifyPendingTx } = useTransactionNotification();
  const swapHash = encode(new Uint8Array(32).fill(5), Encoding.TxHash);
  const payload = 'payload' in notificationState ? notificationState.payload : undefined;
  const payloadType = payload?.type;
  const sellCancelled = payload?.type === TxPayloadType.ApproveAllowance && payload.sellCancelled;
  useEffect(() => {
    if (swapStarted && payloadType && payloadType !== TxPayloadType.SwapToken) {
      setSwapReplaced(true);
    }
  }, [swapStarted, payloadType]);
  onSignRequest = setAwaitingSignature;
  const selectOther = () => {
    sdk.selectAccount(other.address);
    selectAccount(other.address);
  };
  return (
    <>
      <TradeRecoverySync />
      <output data-testid="active-account">{activeAccount}</output>
      <output data-testid="notification">
        {notificationState.status}
        {' '}
        {payloadType}
        {sellCancelled && ' sellCancelled'}
      </output>
      <output data-testid="swap-confirmations">{swapConfirmations}</output>
      <output data-testid="swap-replaced">{Number(swapReplaced)}</output>
      <button type="button" onClick={selectOther}>Switch wallet</button>
      <button
        type="button"
        onClick={() => {
          setSwapStarted(true);
          notifyPendingTx({
            type: TxPayloadType.SwapToken,
            amountIn: '1',
            amountOut: '2',
            tokenInSymbol: 'ONE',
            tokenOutSymbol: 'TWO',
          }, swapHash, { onConfirmed: () => setSwapConfirmations((count) => count + 1) });
        }}
      >
        Start swap notification
      </button>
      {awaitingSignature && (
        <div role="group" aria-label="Synthetic wallet">
          <button type="button" onClick={() => signRequest?.approve()}>Sign</button>
          <button type="button" onClick={() => signRequest?.reject()}>Reject</button>
        </div>
      )}
      {opened ? (
        <TradeCard close={() => setOpened(false)} />
      ) : (
        <button type="button" onClick={() => setOpened(true)}>Reopen trade card</button>
      )}
    </>
  );
};

createRoot(document.getElementById('root')!).render(
  <Provider>
    <AeSdkContext.Provider value={wallet}>
      <QueryClientProvider client={client}>
        <TransactionNotificationProvider>
          <RecoveryPage />
        </TransactionNotificationProvider>
      </QueryClientProvider>
    </AeSdkContext.Provider>
  </Provider>,
);
