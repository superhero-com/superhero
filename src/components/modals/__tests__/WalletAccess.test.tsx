import { createStore, Provider } from 'jotai';
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import en from '@/locales/en.json';
import { changeLanguage } from '@/i18n';
import OnboardingModal from '../OnboardingModal';
import ConnectWalletModal from '../ConnectWalletModal';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  trigger: vi.fn(),
  open: vi.fn(),
  launched: false,
  standalone: false,
  available: true,
}));

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ activeAccount: null, addStaticAccount: vi.fn() }),
  useWalletConnect: () => ({ connectWallet: mocks.connect, connectingWallet: false }),
}));
vi.mock('@/hooks/usePasskeyConnect', () => ({
  hasDeviceVault: () => false,
  usePasskeyConnect: () => ({
    available: mocks.available,
    availabilityChecked: true,
    deviceWallet: 'none',
    trigger: mocks.trigger,
    openDeviceWallet: mocks.open,
    needsOnboarding: mocks.launched,
    state: 'idle',
  }),
}));
vi.mock('@/utils/displayMode', () => ({ isStandalone: () => mocks.standalone }));
vi.mock('@/features/wallet/components/WalletOnboarding', () => ({
  default: ({ entry }: { entry: string }) => <p>{entry}</p>,
}));

const copy = en.common.walletAccess;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

function mount() {
  const onClose = vi.fn();
  const onConnected = vi.fn();
  const store = createStore();
  const view = () => (
    <MemoryRouter>
      <Provider store={store}>
        <ConnectWalletModal onClose={onClose} onConnected={onConnected} />
      </Provider>
    </MemoryRouter>
  );
  const { rerender } = render(view());
  return { onClose, onConnected, refresh: () => rerender(view()) };
}

describe('shared wallet access', () => {
  beforeEach(async () => {
    await changeLanguage('en');
    vi.clearAllMocks();
    mocks.available = true;
    mocks.standalone = false;
    mocks.launched = false;
    mocks.connect.mockResolvedValue(null);
  });

  it('explains both choices without initiating a connection or creating credentials', () => {
    expect(ConnectWalletModal).toBe(OnboardingModal);
    const { onClose, onConnected } = mount();
    expect(screen.getByText(copy.lead)).toBeVisible();
    expect(screen.getByText(copy.privacy)).toBeVisible();
    click(/Create a wallet/);
    expect(screen.getByText(copy.backup)).toBeVisible();
    expect(screen.getByRole('heading', { name: copy.start })).toHaveFocus();
    click('Back');
    expect(screen.getByRole('button', { name: /Create a wallet/ })).toHaveFocus();
    click(/Use an existing wallet/);
    expect(screen.getByText(copy.approve)).toBeVisible();
    click('Back');
    click('Close');
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConnected).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(mocks.trigger).not.toHaveBeenCalled();
  });

  it('prepares for a device prompt before handing off to passkey setup', () => {
    mount();
    click(/Create a wallet/);
    expect(screen.getByText(copy.passkeyStep)).toBeVisible();
    expect(mocks.trigger).not.toHaveBeenCalled();
    click(copy.startPasskey);
    expect(mocks.trigger).toHaveBeenCalledOnce();
  });

  it('explains what to write down before starting a local phrase backup', () => {
    mocks.available = false;
    mount();
    click(/Create a wallet/);
    expect(screen.getByText(copy.phraseStep)).toBeVisible();
    expect(mocks.open).not.toHaveBeenCalled();
    click(copy.show);
    expect(mocks.open).toHaveBeenCalledOnce();
    expect(mocks.trigger).not.toHaveBeenCalled();
  });

  it('keeps browser sign-in external and offers retry help for an unanswered request', async () => {
    const { onConnected } = mount();
    click(/Use an existing wallet/);
    expect(screen.queryByText(copy.importAction)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect wallet' })).toHaveClass('sh-wallet');
    click('Connect wallet');
    expect(await screen.findByText(copy.pending)).toBeVisible();
    expect(mocks.connect).toHaveBeenCalledOnce();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('routes returning users to the saved passkey guide and never starts creation', async () => {
    const { refresh } = mount();
    click(/Use an existing wallet/);
    click(copy.restore);
    mocks.launched = true;
    refresh();
    expect(await screen.findByText('restore')).toBeVisible();
    expect(mocks.open).toHaveBeenCalledOnce();
    expect(mocks.trigger).not.toHaveBeenCalled();
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('offers local import only in the installed app and only after confirmation', async () => {
    mocks.standalone = true;
    mount();
    click(/Use an existing wallet/);
    expect(screen.getByText(copy.importStep)).toBeVisible();
    expect(screen.queryByText('import')).toBeNull();
    click(copy.importAction);
    await waitFor(() => expect(screen.getByText('import')).toBeVisible());
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});
