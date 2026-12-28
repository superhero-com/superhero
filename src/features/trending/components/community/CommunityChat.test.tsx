import { fireEvent, render, screen } from '@testing-library/react';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import CommunityChat from './CommunityChat';

const state = vi.hoisted(() => ({
  enabled: true, mobile: false, installed: false, account: '',
}));
vi.mock('@/features/chat/core/relay-config', () => ({
  isChatRelayConfigured: () => state.enabled,
}));
vi.mock('@/hooks/useAeSdk', () => ({
  useAeSdk: () => ({ activeAccount: state.account }),
}));
vi.mock('@/utils/displayMode', () => ({
  isMobileDevice: () => state.mobile, isStandalone: () => state.installed,
}));
vi.mock('@/features/nostr-link', () => ({ NostrLinkGate: () => null }));
vi.mock('@/features/chat/views/RoomView', () => ({
  default: ({ communityAddress }: { communityAddress: string }) => <p>{communityAddress}</p>,
}));
vi.mock('@/components/ConnectWalletButton', () => ({
  ConnectWalletButton: () => <button type="button">Connect wallet</button>,
}));
vi.mock('@/components/PwaInstallGuide', () => ({
  PwaInstallGuide: ({ open }: { open: boolean }) => (open ? <div>Install guide</div> : null),
}));

const post = vi.fn();
const view = () => <CommunityChat saleAddress="ct_music_sale" tag="MUSIC" onPost={post} />;

describe('community chat', () => {
  beforeEach(() => {
    Object.assign(state, {
      enabled: true, mobile: false, installed: false, account: '',
    });
    post.mockClear();
  });

  it('does not open a room while signed out and passes the sale to the gated room on sign-in', () => {
    const { rerender } = render(view());
    expect(screen.getByRole('button', { name: 'Connect wallet' })).toBeVisible();
    expect(screen.queryByText('ct_music_sale')).toBeNull();
    state.account = 'ak_holder';
    rerender(view());
    expect(screen.getByText('ct_music_sale')).toBeVisible();
  });

  it('offers public posts when there is no relay', () => {
    state.enabled = false;
    state.account = 'ak_holder';
    render(view());
    expect(screen.queryByText('ct_music_sale')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Write a public post' }));
    expect(post).toHaveBeenCalledOnce();
  });

  it('keeps phone chat in the installed app', () => {
    state.mobile = true;
    state.account = 'ak_holder';
    const { rerender } = render(view());
    expect(screen.queryByText('ct_music_sale')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'How to install' }));
    expect(screen.getByText('Install guide')).toBeVisible();
    state.installed = true;
    rerender(view());
    expect(screen.getByText('ct_music_sale')).toBeVisible();
  });
});
