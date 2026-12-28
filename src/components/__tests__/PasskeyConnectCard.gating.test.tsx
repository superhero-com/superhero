import React from 'react';
import {
  render, screen, act, fireEvent,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

/**
 * Creation and signing must agree on where the inline wallet exists.
 *
 * They now agree by being unconditional on both sides: this card is offered on
 * every surface, and `inlineSignerIndex` installs the in-page signer for any
 * address in the manifest — which is exactly the set of wallets this card can
 * create. The previous disagreement is what these tests guard against: the card
 * was offered in a browser tab while the signer refused there, so a real,
 * fundable account was created whose signatures went to an external wallet that
 * never held its key. The fix went the other way (signer follows the card), so
 * the browser-tab case below asserts the card renders rather than disappears.
 */
const mocks = vi.hoisted(() => ({
  standalone: true,
  available: true,
  availabilityChecked: true,
  needsOnboarding: false,
  trigger: vi.fn(),
  openDeviceWallet: vi.fn(),
  deviceWallet: 'none' as string,
  state: 'idle' as string,
  errorMsg: null as string | null,
  connectedAddress: null as string | null,
  addStaticAccount: vi.fn(),
}));

vi.mock('@/utils/displayMode', () => ({
  isStandalone: () => mocks.standalone,
  isIOSWebKit: () => false,
}));

vi.mock('@/hooks', () => ({
  useAeSdk: () => ({ addStaticAccount: mocks.addStaticAccount }),
}));

vi.mock('@/hooks/usePasskeyConnect', () => ({
  hasDeviceVault: (d: string) => d === 'passkey' || d === 'other-factors',
  usePasskeyConnect: () => ({
    available: mocks.available,
    availabilityChecked: mocks.availabilityChecked,
    state: mocks.state,
    errorMsg: mocks.errorMsg,
    needsOnboarding: mocks.needsOnboarding,
    deviceWallet: mocks.deviceWallet,
    connectedAddress: mocks.connectedAddress,
    trigger: mocks.trigger,
    openDeviceWallet: mocks.openDeviceWallet,
    resetOnboarding: vi.fn(),
    loading: false,
  }),
}));

const { default: PasskeyConnectCard } = await import('../PasskeyConnectCard');

const mount = async () => {
  await act(async () => { render(<PasskeyConnectCard onConnected={vi.fn()} />); });
};

describe('PasskeyConnectCard — offered everywhere the wallet can actually sign', () => {
  beforeEach(() => {
    mocks.standalone = true;
    mocks.available = true;
    mocks.availabilityChecked = true;
    mocks.needsOnboarding = false;
    mocks.trigger.mockClear();
    mocks.openDeviceWallet.mockClear();
    mocks.deviceWallet = 'none';
    mocks.state = 'idle';
    mocks.errorMsg = null;
    mocks.addStaticAccount.mockClear();
    mocks.connectedAddress = null;
  });

  it('offers the passkey option in an installed PWA', async () => {
    await mount();
    expect(screen.getByRole('button', { name: /passkey/i })).toBeInTheDocument();
  });

  it('offers the passkey option in a plain browser tab too', async () => {
    // The third login option on the website. It disappeared when the card was
    // gated to standalone + a build flag, leaving the modal with two cards.
    mocks.standalone = false;
    await mount();
    expect(screen.getByRole('button', { name: /passkey/i })).toBeInTheDocument();
  });

  it('names this device’s passphrase-only wallet instead of a passkey it does not have', async () => {
    // Advertising "Passkey" over a vault with no webauthn factor is what made
    // the old dead end read as a broken button.
    mocks.deviceWallet = 'other-factors';
    await mount();

    const card = screen.getByRole('button', { name: /this device.s wallet/i });
    expect(card).toBeEnabled();
    fireEvent.click(card);
    expect(mocks.trigger).toHaveBeenCalled();
  });

  it('routes a failed ceremony to the fallback it just promised', async () => {
    // Re-running `trigger` would only re-fail; the error must not be the last word.
    mocks.deviceWallet = 'passkey';
    mocks.state = 'error';
    mocks.errorMsg = 'Passkey failed.';
    await mount();

    const card = screen.getByRole('button', { name: /tap to unlock another way/i });
    fireEvent.click(card);

    expect(mocks.openDeviceWallet).toHaveBeenCalled();
    expect(mocks.trigger).not.toHaveBeenCalled();
  });

  it('opens the device wallet after a refused prompt instead of asking again', async () => {
    mocks.deviceWallet = 'passkey';
    mocks.state = 'cancelled';
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /tap to unlock another way/i }));

    expect(mocks.openDeviceWallet).toHaveBeenCalled();
    expect(mocks.trigger).not.toHaveBeenCalled();
  });

  it('asks again after a refused prompt when there is no wallet to open', async () => {
    mocks.state = 'cancelled';
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /tap to try again/i }));

    expect(mocks.trigger).toHaveBeenCalled();
    expect(mocks.openDeviceWallet).not.toHaveBeenCalled();
  });

  it('leaves the error alone when there is no wallet to fall back to', async () => {
    mocks.deviceWallet = 'none';
    mocks.state = 'error';
    mocks.errorMsg = 'Passkey failed.';
    await mount();

    expect(screen.queryByText(/tap to unlock another way/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /passkey/i }));
    expect(mocks.openDeviceWallet).not.toHaveBeenCalled();
  });
});

describe('PasskeyConnectCard — a device that cannot create a passkey (#730)', () => {
  beforeEach(() => {
    mocks.standalone = false;
    mocks.available = false;
    mocks.availabilityChecked = true;
    mocks.needsOnboarding = false;
    mocks.trigger.mockClear();
    mocks.openDeviceWallet.mockClear();
    mocks.deviceWallet = 'none';
    mocks.state = 'idle';
    mocks.errorMsg = null;
  });

  it('offers to create a wallet with a recovery phrase instead of a disabled card', async () => {
    // The dead end this pins: the card read "Not available on this device/browser"
    // and was disabled, and nothing else in the modal could create a wallet.
    await mount();

    const card = screen.getByRole('button', { name: /create a wallet/i });
    expect(card).toBeEnabled();
    expect(card).toHaveTextContent(/recovery phrase/i);
    expect(card).not.toHaveTextContent(/recommended/i);
  });

  it('opens the setup flow on a new phrase, never the passkey ceremony', async () => {
    const view = render(<PasskeyConnectCard onConnected={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /create a wallet/i }));

    expect(mocks.openDeviceWallet).toHaveBeenCalled();
    expect(mocks.trigger).not.toHaveBeenCalled();

    // The real flow, lazily loaded: it must land on the phrase, not a ceremony.
    mocks.needsOnboarding = true;
    view.rerender(<PasskeyConnectCard onConnected={vi.fn()} />);
    expect(await screen.findByRole(
      'heading',
      { name: /write down your recovery phrase/i },
      { timeout: 15000 },
    )).toBeInTheDocument();
  });

  it('keeps opening a wallet already on this device', async () => {
    mocks.deviceWallet = 'other-factors';
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /this device.s wallet/i }));
    expect(mocks.trigger).toHaveBeenCalled();
  });

  it('waits for the passkey check before offering either path', async () => {
    // Until the probe answers, "no passkey" is unknown, so a tap must not be
    // routed to the phrase on a device that can in fact create a passkey.
    mocks.availabilityChecked = false;
    await mount();

    expect(screen.queryByRole('button', { name: /create a wallet/i })).toBeNull();
    expect(screen.getByRole('button', { name: /passkey/i })).toBeDisabled();
  });
});

describe('PasskeyConnectCard — a proven passkey actually connects', () => {
  beforeEach(() => {
    mocks.standalone = true;
    mocks.addStaticAccount.mockClear();
    mocks.connectedAddress = null;
  });

  it('registers the account and notifies the caller once the vault has opened', async () => {
    // The dead end this pins: the ceremony ran, the card returned to idle, and
    // onConnected was never called — so a user with a passkey wallet could tap
    // Passkey, authenticate, and stay disconnected with no error shown.
    mocks.connectedAddress = 'ak_proven';
    const onConnected = vi.fn();

    await act(async () => { render(<PasskeyConnectCard onConnected={onConnected} />); });

    expect(mocks.addStaticAccount).toHaveBeenCalledWith('ak_proven');
    expect(onConnected).toHaveBeenCalledWith('ak_proven');
  });

  it('connects nobody while no passkey has been proven', async () => {
    const onConnected = vi.fn();

    await act(async () => { render(<PasskeyConnectCard onConnected={onConnected} />); });

    expect(mocks.addStaticAccount).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('connects once even when the caller re-renders with a fresh callback', async () => {
    mocks.connectedAddress = 'ak_proven';
    const onConnected = vi.fn();
    // Inline on purpose: a fresh identity per render is what re-fires the effect.
    const view = render(<PasskeyConnectCard onConnected={(a) => onConnected(a)} />);
    await act(async () => {
      view.rerender(<PasskeyConnectCard onConnected={(a) => onConnected(a)} />);
    });

    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(mocks.addStaticAccount).toHaveBeenCalledTimes(1);
  });
});
