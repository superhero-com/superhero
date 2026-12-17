import { render, screen } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { TransactionNotificationBanner } from '../TransactionNotificationBanner';

const state = vi.hoisted(() => ({ status: 'submitted', message: '', payload: { type: 'social_graph', action: 'follow', targetAddress: 'ak_target' } }));
vi.mock('../transaction-notification.context', async (original) => ({
  ...await original<typeof import('../transaction-notification.context')>(),
  useTransactionNotification: () => ({ notificationState: state, dismissNotification: vi.fn() }),
}));

it.each(['follow', 'unfollow', 'block', 'unblock'])('renders %s feedback for wallet, pending and confirmed states', (action) => {
  state.payload.action = action;
  state.status = 'submitted';
  const view = render(<TransactionNotificationBanner />);
  expect(screen.getByText('Confirm in your wallet')).toBeInTheDocument();
  state.status = 'pending';
  view.rerender(<TransactionNotificationBanner />);
  expect(screen.getByText('Updating connection…')).toBeInTheDocument();
  state.status = 'confirmed';
  view.rerender(<TransactionNotificationBanner />);
  expect(screen.getByText('Connection updated')).toBeInTheDocument();
});

it('wraps social graph errors so the full message remains visible', () => {
  state.status = 'error';
  state.payload.action = 'follow';
  state.message = "You're following the maximum of 10,000 accounts. Unfollow someone to follow more.";
  render(<TransactionNotificationBanner />);
  expect(screen.getByText('Transaction failed')).toBeInTheDocument();
  expect(screen.getByText(state.message)).not.toHaveClass('truncate');
});
