import React from 'react';
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import { ShortsApiError } from '@/features/shorts/api';
import shortsRu from '@/features/shorts/locales/ru.json';
import ru from '@/locales/ru.json';

import TipModal from '../TipModal';
import { createSigningSdk, requestSignature } from '../../../__tests__/helpers/signingSdk';
import { CONFIG } from '../../../config';
import { AccountChangedError } from '../../../utils/pinSigner';

const mockSpend = vi.fn();
const mockWaitForTip = vi.fn();
const mockShortSummary = vi.fn();
const mockTrackShortTip = vi.fn();
const mockNodeInfo = vi.fn();
let mockBalance = '100000000000000000000';
let mockActiveAccount: string | undefined = 'ak_sender';
let wallet: ReturnType<typeof createSigningSdk>;
let mockSdk: object;
vi.mock('../../../features/shorts/shorts-tips', () => ({
  shortTipPayload: (target: any) => `TIP_SHORT:${target.network}:${target.contract}:${target.id}`,
  pendingShortTips: () => [],
  shortTipSummary: (...args: any[]) => mockShortSummary(...args),
  trackShortTip: (...args: any[]) => mockTrackShortTip(...args),
}));
const notify = {
  notifySubmitted: vi.fn(), notifyPending: vi.fn(), notifyConfirmed: vi.fn(), notifyError: vi.fn(),
};
vi.mock('../../../features/transaction-notification', () => ({
  TxPayloadType: { Tip: 'tip' }, useTransactionNotification: () => notify,
}));
vi.mock('../../../features/social/utils/tipExecution', () => ({
  waitForTip: (...args: any[]) => mockWaitForTip(...args), tipExecution: vi.fn(),
}));
const mockUseQueryClient = vi.fn();
const mockSetTipStatus = vi.fn();
const mockTrackPostTip = vi.fn();

vi.mock('../../../features/social/utils/pendingTips', () => ({
  trackPostTip: (...args: any[]) => mockTrackPostTip(...args),
}));

vi.mock('../../AeButton', () => ({
  default: ({ children, ...props }: any) => <button type="button" {...props}>{children}</button>,
}));

vi.mock('../../../@components/Address/AddressAvatarWithChainName', () => ({
  AddressAvatarWithChainName: () => <div data-testid="address-avatar" />,
}));

vi.mock('../../../hooks', () => ({
  useAeSdk: () => ({
    sdk: mockSdk,
    activeAccount: mockActiveAccount,
    isActiveAccount: (address: string) => address === mockActiveAccount,
    activeNetwork: { explorerUrl: 'https://explorer.example', networkId: CONFIG.NETWORK },
  }),
  useAccount: () => ({ balanceAettos: mockBalance }),
}));

vi.mock('../../../hooks/useChainName', () => ({
  useChainName: () => ({ chainName: 'alice.chain' }),
}));

vi.mock('@tanstack/react-query', async () => {
  const actual = await vi.importActual<any>('@tanstack/react-query');
  return {
    ...actual,
    useQueryClient: () => mockUseQueryClient(),
  };
});

vi.mock('jotai', async () => {
  const actual = await vi.importActual<any>('jotai');
  return {
    ...actual,
    useAtom: () => [{}, mockSetTipStatus],
  };
});

describe('TipModal', () => {
  let tipState: Record<string, { status: string; updatedAt: number }>;
  let queryClient: {
    getQueryData: ReturnType<typeof vi.fn>;
    setQueryData: ReturnType<typeof vi.fn>;
    invalidateQueries: ReturnType<typeof vi.fn>;
    refetchQueries: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockActiveAccount = 'ak_sender';
    wallet = createSigningSdk('ak_sender');
    mockSdk = Object.assign(wallet.sdk, { spend: mockSpend, getNodeInfo: () => mockNodeInfo() });
    mockBalance = '100000000000000000000';

    tipState = {};
    mockSetTipStatus.mockImplementation((updater: any) => {
      tipState = typeof updater === 'function' ? updater(tipState) : updater;
    });

    queryClient = {
      getQueryData: vi.fn().mockReturnValue({ totalTips: '2' }),
      setQueryData: vi.fn(),
      invalidateQueries: vi.fn(),
      refetchQueries: vi.fn().mockResolvedValue(undefined),
    };
    mockUseQueryClient.mockReturnValue(queryClient);

    mockSpend.mockResolvedValue({ hash: 'th_tip' });
    mockWaitForTip.mockResolvedValue(undefined);
    mockShortSummary.mockResolvedValue({ creator: 'ak_receiver' });
    mockNodeInfo.mockResolvedValue({ nodeNetworkId: CONFIG.NETWORK });
  });

  afterEach(() => changeLanguage('en'));

  it.each(['1', '10', '100'])('uses the selected %s AE preset only after Send tip is clicked', async (amount) => {
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} short={{ network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' }} />);
    expect(screen.getByRole('button', { name: 'Send tip' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: `${amount} AE` }));
    expect(screen.getByLabelText('Amount (AE)')).toHaveValue(amount);
    expect(screen.getByRole('button', { name: `${amount} AE` })).toHaveAttribute('aria-pressed', 'true');
    expect(mockSpend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(mockSpend).toHaveBeenCalledOnce());
    expect(mockSpend.mock.calls[0][0]).toBe(String(BigInt(amount) * 10n ** 18n));
  });

  it('tips nothing once the wallet moved to another account', async () => {
    mockSpend.mockImplementation(async function spend(this: unknown) {
      wallet.switchTo('ak_other');
      await requestSignature(this);
      return { hash: 'th_tip' };
    });
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} payload="TIP_POST:7_v3" />);
    fireEvent.change(screen.getByLabelText('Amount (AE)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));

    await waitFor(() => expect(notify.notifyError)
      .toHaveBeenCalledWith(new AccountChangedError().message, expect.anything()));
    expect(wallet.prompts).toEqual([]);
    expect(mockTrackPostTip).not.toHaveBeenCalled();
  });

  it('allows a custom decimal amount and blocks a preset above the wallet balance', async () => {
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} short={{ network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' }} />);
    fireEvent.click(screen.getByRole('button', { name: '500 AE' }));
    expect(screen.getByLabelText('Amount (AE)')).toHaveValue('500');
    expect(screen.getByRole('button', { name: 'Send tip' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Amount (AE)'), { target: { value: '0.25' } });
    expect(screen.getByRole('button', { name: '500 AE' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(mockSpend).toHaveBeenCalledOnce());
    expect(mockSpend.mock.calls[0][0]).toBe('250000000000000000');
  });

  it('keeps the chosen amount through wallet connection without sending automatically', async () => {
    mockActiveAccount = undefined;
    const onConnect = vi.fn();
    const props = {
      toAddress: 'ak_receiver',
      onClose: vi.fn(),
      onConnect,
      short: { network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' },
    };
    const view = render(<TipModal {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '10 AE' }));
    expect(screen.queryByText('Insufficient balance')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Wallet' }));
    await waitFor(() => expect(onConnect).toHaveBeenCalledOnce());
    mockActiveAccount = 'ak_sender';
    view.rerender(<TipModal {...props} />);
    expect(screen.getByLabelText('Amount (AE)')).toHaveValue('10');
    expect(screen.getByRole('button', { name: 'Send tip' })).toBeEnabled();
    expect(mockSpend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onClose).toHaveBeenCalledOnce();
    expect(mockSpend).not.toHaveBeenCalled();
  });

  it.each(['-5', 'abc', '0', '1E0', '1e0', ' 1 ', '0x10', '1,2.3', '0.0000000000000000001', '1.0000000000000000001'])('blocks invalid %s before signing', (amount) => {
    mockBalance = '0';
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Amount (AE)'), { target: { value: amount } });
    expect(screen.getByRole('alert')).not.toHaveTextContent('Insufficient balance');
    expect(screen.getByRole('button', { name: 'Send tip' })).toBeDisabled();
    expect(mockSpend).not.toHaveBeenCalled();
  });

  it.each([['1,5', '1500000000000000000'], ['1.5', '1500000000000000000'], ['0.000000000000000001', '1']])('spends the exact amount for %s', async (amount, expected) => {
    mockBalance = expected;
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Amount (AE)'), { target: { value: amount } });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(mockSpend).toHaveBeenCalledOnce());
    expect(mockSpend.mock.calls[0][0]).toBe(expected);
  });

  it('rejects a tip one aetto above the exact balance', () => {
    mockBalance = '999999999999999999';
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Amount (AE)'), { target: { value: '1' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Insufficient balance');
    expect(screen.getByRole('button', { name: 'Send tip' })).toBeDisabled();
  });

  it('marks post tips as successful and optimistically bumps the cached total', async () => {
    const onClose = vi.fn();

    render(
      <TipModal
        toAddress="ak_receiver"
        onClose={onClose}
        payload="TIP_POST:post-123"
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('0.0'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));

    await waitFor(() => {
      expect(mockSpend).toHaveBeenCalledTimes(1);
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(tipState['ak_receiver|post-123_v3']?.status).toBe('success');

    const optimisticUpdate = queryClient.setQueryData.mock.calls.find(
      ([key]) => JSON.stringify(key) === JSON.stringify(['post-tip-summary', 'post-123_v3']),
    )?.[1];

    expect(typeof optimisticUpdate).toBe('function');
    expect(optimisticUpdate({ totalTips: '2' })).toEqual({ totalTips: '5' });
    // Kept until the backend counts it, so a reload still shows 5.
    expect(mockTrackPostTip).toHaveBeenCalledWith({
      account: 'ak_sender',
      txHash: 'th_tip',
      postId: 'post-123_v3',
      amount: '3',
      expectedTotal: 5,
    });
  });

  it('does not wait on a tip to yourself, which the backend never counts', async () => {
    render(
      <TipModal
        toAddress="ak_sender"
        onClose={vi.fn()}
        payload="TIP_POST:post-123"
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('0.0'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));

    await waitFor(() => expect(mockSpend).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(tipState['ak_sender|post-123_v3']?.status).toBe('success'));
    expect(mockTrackPostTip).not.toHaveBeenCalled();
  });
  it('keeps broadcast pending until verified mining and uses no extra confirmations', async () => {
    let mined!: () => void;
    mockWaitForTip.mockImplementation(() => new Promise<void>((resolve) => { mined = resolve; }));
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} payload="TIP_POST:post-123" />);
    fireEvent.change(screen.getByPlaceholderText('0.0'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(mockWaitForTip).toHaveBeenCalledTimes(1));
    expect(mockSpend.mock.calls[0][2]).toMatchObject({ waitMined: false, confirm: false });
    expect(tipState['ak_receiver|post-123_v3']?.status).toBe('pending');
    expect(notify.notifyConfirmed).not.toHaveBeenCalled();
    expect(queryClient.setQueryData).not.toHaveBeenCalled();
    mined();
    await waitFor(() => expect(notify.notifyConfirmed).toHaveBeenCalledTimes(1));
    expect(tipState['ak_receiver|post-123_v3']?.status).toBe('success');
  });

  it.each(['Wallet rejected', 'The tip transaction failed'])('reports %s without increasing the total', async (message) => {
    if (message === 'Wallet rejected') mockSpend.mockRejectedValue(new Error(message));
    else mockWaitForTip.mockRejectedValue(new Error(message));
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} payload="TIP_POST:post-123" />);
    fireEvent.change(screen.getByPlaceholderText('0.0'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(notify.notifyError).toHaveBeenCalledWith(
      message,
      expect.anything(),
    ));
    expect(notify.notifyConfirmed).not.toHaveBeenCalled();
    expect(queryClient.setQueryData).not.toHaveBeenCalled();
    expect(mockTrackPostTip).not.toHaveBeenCalled();
  });
  it('uses the shared spend flow and records the Short receipt at broadcast for recovery', async () => {
    const target = { network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' };
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} short={target} />);
    fireEvent.change(screen.getByPlaceholderText('0.0'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(mockTrackShortTip).toHaveBeenCalledWith(expect.objectContaining({
      account: 'ak_sender',
      recipient: 'ak_receiver',
      amount: '3000000000000000000',
      txHash: 'th_tip',
      payload: `TIP_SHORT:${CONFIG.NETWORK}:ct_short:short-123`,
      network: CONFIG.NETWORK,
    }), target));
    expect(mockSpend).toHaveBeenCalledOnce();
    expect(notify.notifyPending).toHaveBeenCalledOnce();
    expect(notify.notifyConfirmed).not.toHaveBeenCalled();
    expect(mockTrackPostTip).not.toHaveBeenCalled();
  });

  it.each(['recipient', 'network'])('prevents a Short tip when the %s binding differs', async (binding) => {
    if (binding === 'recipient') mockShortSummary.mockResolvedValue({ creator: 'ak_other' });
    else mockNodeInfo.mockResolvedValue({ nodeNetworkId: 'wrong_network' });
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} short={{ network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' }} />);
    fireEvent.change(screen.getByPlaceholderText('0.0'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(notify.notifyError).toHaveBeenCalledOnce());
    expect(mockSpend).not.toHaveBeenCalled();
    expect(mockTrackShortTip).not.toHaveBeenCalled();
  });

  it.each([
    ['API failure', () => mockShortSummary.mockRejectedValueOnce(new ShortsApiError('Short not found', 404)), shortsRu.errors.api.notFound],
    ['missing transaction hash', () => mockSpend.mockResolvedValueOnce({}), ru.common.shorts.tipMissingHash],
  ])('reports a Short tip %s in the selected language', async (_reason, fail, message) => {
    fail();
    await changeLanguage('ru');
    const target = { network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' };
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} short={target} />);
    fireEvent.change(screen.getByPlaceholderText('0.0'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: ru.common.modals.tip.sendTip }));

    await waitFor(() => expect(notify.notifyError).toHaveBeenCalledWith(
      message,
      expect.anything(),
    ));
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(mockTrackShortTip).not.toHaveBeenCalled();
  });
});
