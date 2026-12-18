import {
  AeSdk, encode, Encoding, Node, type AccountBase,
} from '@aeternity/aepp-sdk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider } from 'jotai';
import type { ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import '@/i18n';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { AeSdkContext } from '@/context/AeSdkProvider';
import TokenTradePanel from '@/features/trending/components/TokenTradePanel';
import { TradeRecoverySync } from '@/features/trending/components/TradeRecoverySync';
import { useTokenTrade } from '@/features/trending/hooks/useTokenTrade';
import {
  TransactionNotificationBanner, TransactionNotificationProvider,
} from '@/features/transaction-notification';
import WalletSignPrompt from '@/features/wallet/components/WalletSignPrompt';
import { deriveAccount } from '@/features/wallet/derivation';
import { kekFromPassphrase, type Argon2idKdf } from '@/features/wallet/factors';
import { createInlineSdkAccount } from '@/features/wallet/inline-sdk-account';
import { requestUnlock } from '@/features/wallet/unlock-broker';
import { toB64 } from '@/features/wallet/vault';
import { createVault } from '@/features/wallet/vault-record';
import { createInMemoryVaultStore } from '@/features/wallet/vault-store';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon about';
// The spec types this into the wallet prompt.
const PASSPHRASE = 'example passphrase';

// A cheap KDF: the prompt derives the key again for every signature.
const kdf: Argon2idKdf = {
  alg: 'argon2id', salt: toB64(crypto.getRandomValues(new Uint8Array(16))), m: 256, t: 1, p: 1,
};
const record = await createVault(MNEMONIC, {
  id: crypto.randomUUID(),
  type: 'passphrase',
  label: 'Passphrase',
  createdAt: Date.now(),
  kdf,
  kek: await kekFromPassphrase(PASSPHRASE, kdf),
}, Date.now());
const { address } = deriveAccount(MNEMONIC, 0);
const account = createInlineSdkAccount({
  address, index: 0, store: createInMemoryVaultStore(record), unlock: requestUnlock,
});
localStorage.setItem('account:activeAccount', JSON.stringify(address));

const node = new Node(new URL('/fake-trade-node', window.location.origin).href, {
  retryCount: 0,
});
const sdk = new AeSdk({
  accounts: [account as unknown as AccountBase], nodes: [{ name: 'test', instance: node }],
});
const wallet = {
  staticAeSdk: sdk, activeNetwork: { networkId: 'ae_uat' },
} as ContextType<typeof AeSdkContext>;
const token = {
  address: encode(new Uint8Array(32).fill(2), Encoding.ContractAddress),
  sale_address: encode(new Uint8Array(32).fill(1), Encoding.ContractAddress),
  name: 'Example',
  symbol: 'EXAMPLE',
  total_supply: '100000000000000000000000',
  decimals: 18,
} as unknown as TokenDto;
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

const TradeCard = () => {
  const trade = useTokenTrade({ token });
  return (
    <>
      <TokenTradePanel token={token} trade={trade} connected onConnect={() => {}} />
      <output data-testid="token-balance">{trade.userBalance}</output>
    </>
  );
};

createRoot(document.getElementById('root')!).render(
  <Provider>
    <AeSdkContext.Provider value={wallet}>
      <QueryClientProvider client={client}>
        <TransactionNotificationProvider>
          <TransactionNotificationBanner />
          <TradeRecoverySync />
          <TradeCard />
          <WalletSignPrompt />
        </TransactionNotificationProvider>
      </QueryClientProvider>
    </AeSdkContext.Provider>
  </Provider>,
);
