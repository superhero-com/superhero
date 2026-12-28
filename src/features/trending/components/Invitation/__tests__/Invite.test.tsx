import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  describe, expect, it, vi,
} from 'vitest';
import Invite from '@/views/Trendminer/Invite';

vi.mock('@/hooks/useAeSdk', () => ({ useAeSdk: () => ({}) }));
vi.mock('@/features/trending/components/Invitation', () => ({
  InviteAndEarnCard: () => <div id="invite-form"><input aria-label="Gift" /></div>,
  CollectRewardsCard: () => <div>Wallet rewards</div>,
  InvitationList: () => <div>Wallet invites</div>,
  RewardsProgram: () => <div>Public posting</div>,
}));

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const open = () => render(<MemoryRouter initialEntries={['/trends/invite']}><Invite /></MemoryRouter>);

describe('Rewards guide', () => {
  it('illustrates qualifying and claiming without showing real wallet actions', () => {
    open();
    expect(screen.getByText('0.09 AE')).toBeInTheDocument();
    press('Add the fourth fan');
    expect(screen.getByText('0.12 AE')).toBeInTheDocument();
    press('Practice claiming');
    expect(screen.getByText('Practice only. No AE moved.')).toBeInTheDocument();
    expect(screen.queryByText('Wallet rewards')).not.toBeInTheDocument();
    press('Try again');
    expect(screen.getByText('0.09 AE')).toBeInTheDocument();
    press('Create invites');
    expect(screen.getByLabelText('Gift')).toHaveFocus();
  });

  it('keeps posting separate from the gift and exposes the real #MUSIC community', () => {
    open();
    expect(screen.getAllByRole('link', { name: '#MUSIC' })[0]).toHaveAttribute('href', '/trends/tokens/MUSIC');
    fireEvent.click(screen.getByRole('link', { name: 'Post on X' }));
    expect(screen.getByText('Public posting')).toBeInTheDocument();
    expect(screen.queryByLabelText('Gift')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Invite friends' }));
    expect(screen.queryByText('Public posting')).not.toBeInTheDocument();
  });
});
