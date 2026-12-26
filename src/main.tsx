import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider } from 'jotai';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { HelmetProvider, Helmet } from 'react-helmet-async';
import { OpenAPI } from './api/generated';
import { API_BASE_URL } from './config';
import { evictLegacyAex9BalancesCache } from './utils/jotaiSafeLocalStorage';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import ToastProvider from './components/ToastProvider';
import { TransactionNotificationProvider, TransactionNotificationBanner } from './features/transaction-notification';
import { PendingTransactionsSync } from './features/pending-transactions/PendingTransactionsSync';
import { TradeRecoverySync } from './features/trending/components/TradeRecoverySync';
import { ViewerAccessProvider } from './features/profile-images/ViewerAccess';
import { ProfileImageProvider } from './features/profile-images/ProfileImageProvider';
import { AeSdkProvider } from './context/AeSdkProvider';
import { AePricePollingProvider } from './context/AePricePollingProvider';
// Mint the single Trusted Types policy before any component mounts a DOM sink.
import './utils/trustedTypes';
import { i18nReady } from './i18n';
import './styles/base.scss';
import './styles/tailwind.css';
import './styles/ui-surfaces.scss';

OpenAPI.BASE = API_BASE_URL;

const root = ReactDOM.createRoot(document.getElementById('root')!);

// Create a client for TanStack Query
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      retry: 1,
    },
  },
});

(async () => {
  evictLegacyAex9BalancesCache();
  await i18nReady;
  root.render(
    <React.StrictMode>
      <HelmetProvider>
        <Helmet>
          <title>Superhero.com – The All‑in‑One Social + Crypto App</title>
        </Helmet>
        <QueryClientProvider client={queryClient}>
          <Provider>
            <AePricePollingProvider>
              <ToastProvider>
                <BrowserRouter>
                  <TransactionNotificationProvider>
                    <TransactionNotificationBanner />
                    <PendingTransactionsSync />
                    <ErrorBoundary>
                      <AeSdkProvider>
                        <TradeRecoverySync />
                        <ProfileImageProvider>
                          <ViewerAccessProvider><App /></ViewerAccessProvider>
                        </ProfileImageProvider>
                      </AeSdkProvider>
                    </ErrorBoundary>
                  </TransactionNotificationProvider>
                </BrowserRouter>
              </ToastProvider>
            </AePricePollingProvider>
          </Provider>
        </QueryClientProvider>
      </HelmetProvider>
    </React.StrictMode>,
  );
})();
