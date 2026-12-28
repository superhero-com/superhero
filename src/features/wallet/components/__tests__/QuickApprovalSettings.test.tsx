import { fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { changeLanguage } from '@/i18n';
import ContentSettingsDialog from '@/components/layout/app-header/ContentSettingsDialog';
import { manifestForFirstAccount, saveManifest } from '../../manifest-store';
import * as quick from '../../quick-approval';
import { createInMemoryVaultStore } from '../../vault-store';
import type { VaultRecord } from '../../vault-record';
import WalletOnboarding from '../WalletOnboarding';
import { QuickApprovalSettings } from '../QuickApprovalSettings';

vi.mock('../../wallet-lifecycle', () => ({
  hasFactor: () => true,
  isPasskeyDerived: () => true,
  createWalletFromPasskey: async () => ({ record: {}, mnemonic: 'test', dek: {} }),
}));
vi.mock('../../derivation', () => ({ deriveAccount: () => ({ address: 'ak_inline' }) }));

const toggle = () => screen.getByRole('switch', { name: 'Quick approvals' });
const input = () => screen.getByRole('textbox', { name: 'Auto-approve below' });
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const settings = (address: string) => {
  localStorage.setItem('account:activeAccount', JSON.stringify(address));
  return render(<Provider><MemoryRouter><ContentSettingsDialog /></MemoryRouter></Provider>);
};

describe('Quick approvals', () => {
  beforeEach(async () => { await changeLanguage('en'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('offers the choice after backup and carries it to Settings and later logins', async () => {
    const view = render(<WalletOnboarding entry="passkey" store={createInMemoryVaultStore()} />);
    const skip = await screen.findByRole('button', { name: 'Skip for now' });
    expect(screen.queryByRole('switch', { name: 'Quick approvals' })).toBeNull();
    fireEvent.click(skip);
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAccessibleDescription(/15 minutes.*less than 1 AE.*maximum gas/);
    expect(screen.getByText(/More → Settings/)).toBeInTheDocument();
    fireEvent.click(toggle());
    expect(input()).toHaveValue('1');
    type('0.25');
    expect(screen.queryByRole('button', { name: 'Stop now' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open wallet' })).toBeEnabled();
    view.unmount();

    const dialog = settings('ak_inline');
    expect(toggle()).toBeChecked();
    expect(input()).toHaveValue('0.25');
    type('0,35');
    dialog.unmount();

    const store = createInMemoryVaultStore({} as VaultRecord);
    render(<WalletOnboarding store={store} />);
    await screen.findByRole('button', { name: 'Continue with this wallet' });
    expect(input()).toHaveValue('0.35');
    fireEvent.click(toggle());
    expect(toggle()).not.toBeChecked();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('hides the setting for external wallets even when a different inline wallet exists', () => {
    saveManifest(manifestForFirstAccount('ak_inline'));
    settings('ak_external');
    expect(screen.queryByRole('switch', { name: 'Quick approvals' })).toBeNull();
  });

  it('shows the last valid limit for invalid input and preserves 18 decimal places', () => {
    const first = render(<QuickApprovalSettings address="ak_inline" />);
    fireEvent.click(toggle());
    type('0.050000000000000001');
    ['', '0', '-1', '1e2', '0.0000000000000000001'].forEach((value) => {
      type(value);
      expect(input()).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('alert')).toHaveTextContent('0.050000000000000001 AE');
    });
    first.unmount();
    const next = render(<QuickApprovalSettings address="ak_other" />);
    expect(toggle()).not.toBeChecked();
    next.unmount();
    render(<QuickApprovalSettings address="ak_inline" />);
    expect(input()).toHaveValue('0.050000000000000001');
    type('1.20');
    expect(input()).toHaveValue('1.20');
    fireEvent.blur(input());
    expect(input()).toHaveValue('1.2');
  });

  it('accepts an Arabic decimal keyboard and displays the saved limit left to right', async () => {
    await changeLanguage('ar');
    render(<QuickApprovalSettings address="ak_inline" />);
    fireEvent.click(screen.getByRole('switch', { name: 'الموافقات السريعة' }));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '٠٫٢٥' } });
    fireEvent.blur(field);
    expect(field).toHaveValue('0.25');
    expect(field.closest('[dir]')).toHaveAttribute('dir', 'ltr');
  });

  it('shows the current allowance and lets users end an active session immediately', () => {
    const stop = vi.fn();
    const save = vi.fn();
    vi.spyOn(quick, 'useQuickApproval').mockReturnValue({
      enabled: true,
      limit: '1',
      remaining: '0.934',
      expiresAt: Date.now() + 300_000,
      save,
      stop,
    });
    render(<QuickApprovalSettings address="ak_inline" />);
    expect(screen.getByRole('status')).toHaveTextContent('0.934 AE left until');
    fireEvent.click(screen.getByRole('button', { name: 'Stop now' }));
    expect(stop).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });
});
