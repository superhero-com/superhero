import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { InvalidTxError } from '@aeternity/aepp-sdk';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { createSigningSdk } from '@/__tests__/helpers/signingSdk';
import { ApiError } from '@/api/generated';
import { CONFIG } from '@/config';
import { changeLanguage } from '@/i18n';
import ProfileSocialActions from '../ProfileSocialActions';

const mocks = vi.hoisted(() => ({
  policy: vi.fn(),
  precheck: vi.fn(),
  follow: vi.fn(),
}));

vi.mock('@/api/socialGraphPolicy', async (original) => ({
  ...await original<typeof import('@/api/socialGraphPolicy')>(),
  getCurrentSocialGraphConfig: () => mocks.policy(),
}));
vi.mock('@/api/generated', async (original) => ({
  ...await original<typeof import('@/api/generated')>(),
  SocialGraphService: {
    getSocialGraphRelationship: async () => ({
      a_follows_b: false, b_follows_a: false, a_blocked_b: false, b_blocked_a: false,
    }),
    precheckSocialGraphAction: (...args: unknown[]) => mocks.precheck(...args),
  },
}));
vi.mock('@aeternity/aepp-sdk', async (original) => ({
  ...await original<typeof import('@aeternity/aepp-sdk')>(),
  Contract: { initialize: async () => ({ follow: mocks.follow }) },
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({
    activeAccount: 'ak_viewer',
    isActiveAccount: () => true,
    sdk: Object.assign(createSigningSdk('ak_viewer').sdk, {
      getNodeInfo: async () => ({ nodeNetworkId: CONFIG.NETWORK }),
    }),
  }),
}));
vi.mock('@/features/transaction-notification', () => ({
  useTransactionNotification: () => ({
    notifySubmitted: vi.fn(),
    notifyConfirmed: vi.fn(),
    notifyError: vi.fn(),
    dismissNotification: vi.fn(),
  }),
  TxPayloadType: { SocialGraph: 'social_graph' },
}));
vi.mock('@/libs/WebSocketClient', () => ({
  default: {
    subscribeForSocialGraphUpdates: () => () => {},
    subscribeForConnection: () => () => {},
  },
}));

function renderActions() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProfileSocialActions targetAddress="ak_target" />
    </QueryClientProvider>,
  );
}

describe('ProfileSocialActions — following without enough AE', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await changeLanguage('en');
    mocks.policy.mockResolvedValue({
      contract_address: 'ct_social',
      network_id: CONFIG.NETWORK,
      frozen: false,
      importing: false,
      max_following: 10_000,
      max_blocked: 10_000,
      follow_cooldown: 0,
    });
    mocks.precheck.mockResolvedValue(undefined);
  });

  it('asks for AE before any signature when the precheck finds the fee unaffordable', async () => {
    const url = '/api/social-graph/precheck';
    mocks.precheck.mockRejectedValue(new ApiError({ method: 'POST', url }, {
      url,
      ok: false,
      status: 422,
      statusText: '',
      body: { error: 'INSUFFICIENT_NETWORK_FUNDS', message: 'INSUFFICIENT_NETWORK_FUNDS' },
    }, 'The caller has insufficient AE for network fees.'));
    renderActions();

    fireEvent.click(await screen.findByRole('button', { name: 'Follow' }));

    expect(await screen.findByText('Add AE to cover the network fee.')).toBeInTheDocument();
    expect(mocks.follow).not.toHaveBeenCalled();
  });

  it('shows the fee and balance when the wallet refuses an unaffordable transaction', async () => {
    mocks.follow.mockRejectedValue(new InvalidTxError('Transaction verification errors', [{
      key: 'InsufficientBalance',
      message: 'Account balance 10001900000000000 is not enough to execute the transaction that costs 25193568270000000',
      checkedKeys: ['amount', 'fee', 'nameFee', 'gasLimit', 'gasPrice'],
    }], 'tx_signed'));
    renderActions();

    fireEvent.click(await screen.findByRole('button', { name: 'Follow' }));

    expect(await screen.findByText('Network fee up to 0.0252 AE. Balance 0.01 AE. Add AE to continue.'))
      .toBeInTheDocument();
  });
});
