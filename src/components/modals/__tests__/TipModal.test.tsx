import React from 'react';
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

import TipModal from '../TipModal';
import { CONFIG } from '../../../config';

const mockSpend = vi.fn();
const mockWaitForTip = vi.fn();
const mockShortSummary = vi.fn();
const mockTrackShortTip = vi.fn();
const mockNodeInfo = vi.fn();
const mockToAettos = vi.fn();
let mockActiveAccount: string | undefined = 'ak_sender';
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
    sdk: { spend: mockSpend, getNodeInfo: () => mockNodeInfo() },
    activeAccount: mockActiveAccount,
    activeNetwork: { explorerUrl: 'https://explorer.example', networkId: CONFIG.NETWORK },
  }),
  useAccount: () => ({ balance: '100000000000000000000' }),
}));

vi.mock('../../../hooks/useChainName', () => ({
  useChainName: () => ({ chainName: 'alice.chain' }),
}));

vi.mock('../../../libs/dex', () => ({
  toAettos: (...args: any[]) => mockToAettos(...args),
  fromAettos: () => '100',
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
    mockToAettos.mockReturnValue(3000000000000000000n);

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

  it.each(['1', '10', '100'])('uses the selected %s AE preset only after Send tip is clicked', async (amount) => {
    render(<TipModal toAddress="ak_receiver" onClose={vi.fn()} short={{ network: CONFIG.NETWORK, contract: 'ct_short', id: 'short-123' }} />);
    expect(screen.getByRole('button', { name: 'Send tip' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: `${amount} AE` }));
    expect(screen.getByLabelText('Amount (AE)')).toHaveValue(amount);
    expect(screen.getByRole('button', { name: `${amount} AE` })).toHaveAttribute('aria-pressed', 'true');
    expect(mockSpend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send tip' }));
    await waitFor(() => expect(mockSpend).toHaveBeenCalledOnce());
    expect(mockToAettos).toHaveBeenCalledWith(amount, 18);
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
    expect(mockToAettos).toHaveBeenCalledWith('0.25', 18);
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
    await waitFor(() => expect(notify.notifyError).toHaveBeenCalledWith(message, expect.anything()));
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
});
