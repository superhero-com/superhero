import React from 'react';
import {
  render, screen, act, fireEvent, waitFor, within,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';

/**
 * Onboarding can't be dismissed — no Escape, no outside-click, no close button —
 * so every step it can enter must offer a live control that moves forward.
 * `exists`, `creating` and `choose` each failed that in a different way.
 */

const mocks = vi.hoisted(() => ({
  record: null as unknown,
  manifest: null as unknown,
  // Installed app by default: importing an existing wallet is offered there and
  // nowhere else, so the import dead-ends below only exist on that surface.
  standalone: true,
  createWalletFromPasskey: vi.fn(),
  addRecoveryCodeFactor: vi.fn(),
  clear: vi.fn(() => Promise.resolve()),
  passkeyUnlock: vi.fn(),
  passphraseUnlock: vi.fn(),
  unlockVault: vi.fn(),
  saveManifest: vi.fn(),
  addPasskeyFactor: vi.fn(),
  importWalletWithDek: vi.fn(),
  recordMnemonicBackedUp: vi.fn(),
}));

vi.mock('@/utils/displayMode', () => ({
  isStandalone: () => mocks.standalone,
  isIOSWebKit: () => false,
  isMobileDevice: () => true,
}));

vi.mock('../../webauthn', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../webauthn')>(),
  isPlatformAuthenticatorAvailable: () => Promise.resolve(true),
  RP_ID: 'superhero.com',
}));

vi.mock('../../vault-store', () => ({
  createIndexedDbVaultStore: () => ({
    load: () => Promise.resolve(mocks.record),
    save: () => Promise.resolve(),
    clear: mocks.clear,
  }),
}));

vi.mock('../../manifest-store', () => ({
  clearManifest: vi.fn(),
  loadManifest: () => mocks.manifest,
  manifestForFirstAccount: (address: string) => (
    { accounts: [{ index: 0, address }], activeAddress: address }
  ),
  saveManifest: (...a: unknown[]) => mocks.saveManifest(...a),
}));

vi.mock('../../wallet-lifecycle', () => ({
  createWalletFromPasskey: (...a: unknown[]) => mocks.createWalletFromPasskey(...a),
  addRecoveryCodeFactor: (...a: unknown[]) => mocks.addRecoveryCodeFactor(...a),
  addPasskeyFactor: (...a: unknown[]) => mocks.addPasskeyFactor(...a),
  importWalletWithDek: (...a: unknown[]) => mocks.importWalletWithDek(...a),
  recordMnemonicBackedUp: (...a: unknown[]) => mocks.recordMnemonicBackedUp(...a),
  hasFactor: (r: { factors: { type: string }[] }, t: string) => r.factors.some((f) => f.type === t),
  isPasskeyDerived: (r: { factors: { webauthn?: { prfSalt?: string } }[] }) => r.factors
    .some((f) => f.webauthn?.prfSalt === 'SEED'),
  passkeyUnlockProvider: () => mocks.passkeyUnlock,
  passphraseUnlockProvider: (p: string) => () => mocks.passphraseUnlock(p),
  deriveRecoveredWallet: vi.fn(),
  commitRecoveredWallet: vi.fn(),
}));

vi.mock('../../vault-record', () => ({
  unlockVault: (...a: unknown[]) => mocks.unlockVault(...a),
}));

vi.mock('../../derivation', () => ({
  deriveAccount: () => ({ address: 'ak_test1234' }),
}));

const { default: WalletOnboarding } = await import('../WalletOnboarding');
const { PRF_UNSUPPORTED } = await import('../../webauthn');

const mount = async (props = {}) => {
  await act(async () => { render(<WalletOnboarding {...props} />); });
};

/** A promise the test resolves on demand, to park an await mid-flight. */
const deferred = () => {
  let resolve!: (v: unknown) => void;
  const promise = new Promise<unknown>((r) => { resolve = r; });
  return { promise, resolve };
};

/** A COMPLETE wallet — passkey plus the mandatory recovery code. */
const FAKE_RECORD = { factors: [{ type: 'webauthn-prf' }, { type: 'recovery-code' }] };
/** What the browser throws for a dismissed prompt, a timeout and an OS-side failure alike. */
const REFUSED = new DOMException('See: https://www.w3.org/TR/webauthn-2/', 'NotAllowedError');
/** Real phrase — `../mnemonic` is deliberately unmocked, so the checksum is verified. */
const VALID_MNEMONIC = `${'abandon '.repeat(11)}about`;

describe('WalletOnboarding — no step is a dead end', () => {
  beforeEach(() => {
    mocks.record = null;
    mocks.manifest = null;
    mocks.standalone = true;
    mocks.createWalletFromPasskey.mockReset();
    mocks.addRecoveryCodeFactor.mockReset();
    mocks.addPasskeyFactor.mockReset();
    mocks.clear.mockClear();
  });

  describe('a wallet with no passkey can still gain one', () => {
    /**
     * `protect` offers "Skip — use my passphrase", and onboarding used to be the
     * only place `addPasskeyFactor` was reachable from — so that skip was
     * permanent, and the connect modal's passkey card then had nothing to run.
     */
    const PASSPHRASE_ONLY = { factors: [{ type: 'passphrase' }, { type: 'recovery-code' }] };

    beforeEach(() => {
      mocks.record = PASSPHRASE_ONLY;
      mocks.manifest = { accounts: [{ index: 0, address: 'ak_existing' }], activeAddress: 'ak_existing' };
      mocks.passphraseUnlock.mockResolvedValue({ factorId: 'f0', kek: {} });
      mocks.unlockVault.mockResolvedValue({ mnemonic: VALID_MNEMONIC, dek: {} });
    });

    it('offers to add device unlock, behind the one unlock enrolling it needs', async () => {
      await mount();
      await screen.findByText(/add your device.s own unlock/i);

      // Not offered before the unlock: enrolling a factor requires the DEK.
      expect(screen.queryByRole('button', { name: /set up device unlock/i })).not.toBeInTheDocument();

      const input = screen.getByPlaceholderText('passphrase');
      fireEvent.change(input, { target: { value: 'correct horse battery staple' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /unlock with passphrase/i }));
      });

      expect(await screen.findByRole('button', { name: /set up device unlock/i })).toBeEnabled();
    });

    it('enrolls without walking into a recovery-code step the wallet already passed', async () => {
      // goToRecovery would mint a SECOND code and demand it be saved — the first
      // one is still valid, so that screen would be a lie plus a lost code.
      mocks.addPasskeyFactor.mockResolvedValue({
        factors: [...PASSPHRASE_ONLY.factors, { type: 'webauthn-prf' }],
      });
      await mount();

      fireEvent.change(await screen.findByPlaceholderText('passphrase'), { target: { value: 'pass' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /unlock with passphrase/i }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /set up device unlock/i }));
      });

      expect(mocks.addPasskeyFactor).toHaveBeenCalledTimes(1);
      expect(mocks.addRecoveryCodeFactor).not.toHaveBeenCalled();
      expect(screen.queryByText(/save your recovery code/i)).not.toBeInTheDocument();
      // The screen doesn't change, so it has to say the ceremony landed.
      expect(await screen.findByText(/device unlock is set up/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /continue with this wallet/i })).toBeEnabled();
    });

    it('explains a refused enrollment in plain words and leaves it retryable', async () => {
      let refuse!: () => void;
      mocks.addPasskeyFactor.mockReturnValue(new Promise((_, reject) => {
        refuse = () => reject(REFUSED);
      }));
      await mount();

      fireEvent.change(await screen.findByPlaceholderText('passphrase'), { target: { value: 'pass' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /unlock with passphrase/i }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /set up device unlock/i }));
      });
      expect(screen.getByText(/it will ask twice/i)).toBeInTheDocument();
      await act(async () => { refuse(); });

      expect(await screen.findByText(/couldn’t set up device unlock: the passkey check didn’t finish/i))
        .toBeInTheDocument();
      expect(screen.queryByText(/it will ask twice/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/w3\.org/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /set up device unlock/i })).toBeEnabled();
    });

    it('keeps the recovery-code retry when that enrollment is what failed', async () => {
      // The unlock leaves a DEK behind, but repair outranks the passkey offer:
      // replacing these controls would strand the retry for the MANDATORY code
      // behind a passkey ceremony the user may not be able to complete.
      mocks.record = { factors: [{ type: 'passphrase' }] };
      mocks.addRecoveryCodeFactor.mockRejectedValue(new Error('quota'));
      await mount();

      fireEvent.change(await screen.findByPlaceholderText('passphrase'), { target: { value: 'pass' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /unlock with passphrase/i }));
      });

      expect(screen.getByRole('button', { name: /unlock with passphrase/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /set up device unlock/i })).not.toBeInTheDocument();
    });

    it('does not offer the passkey it already has', async () => {
      mocks.record = FAKE_RECORD;
      await mount();
      await screen.findByRole('button', { name: /continue with this wallet/i });

      expect(screen.queryByText(/add your device.s own unlock/i)).not.toBeInTheDocument();
    });
  });

  describe('the `exists` screen', () => {
    beforeEach(() => {
      mocks.record = FAKE_RECORD;
      mocks.manifest = { accounts: [{ index: 0, address: 'ak_existing' }], activeAddress: 'ak_existing' };
    });

    it('offers a non-destructive way forward, and it is the primary action', async () => {
      // Previously the only control on this screen erased the wallet.
      const onComplete = vi.fn();
      await mount({ onComplete });

      const cta = await screen.findByRole('button', { name: /continue with this wallet/i });
      expect(cta).toBeEnabled();

      fireEvent.click(cta);
      expect(onComplete).toHaveBeenCalledWith(FAKE_RECORD, 'ak_existing');
    });

    it('no longer claims an unlock screen that does not exist', async () => {
      await mount();
      await screen.findByRole('button', { name: /continue with this wallet/i });
      expect(screen.queryByText(/unlocking is the next screen/i)).not.toBeInTheDocument();
    });

    it('does not erase the wallet on a single tap — erasing must be confirmed', async () => {
      await mount();

      fireEvent.click(await screen.findByRole('button', { name: /erase this device.s wallet/i }));

      // Armed, not erased.
      expect(mocks.clear).not.toHaveBeenCalled();
      expect(screen.getByText(/funds in it are gone for good/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /keep my wallet/i })).toBeInTheDocument();
    });

    it('lets the user back out of erasing', async () => {
      await mount();
      fireEvent.click(await screen.findByRole('button', { name: /erase this device.s wallet/i }));
      fireEvent.click(screen.getByRole('button', { name: /keep my wallet/i }));

      expect(mocks.clear).not.toHaveBeenCalled();
      expect(await screen.findByRole('button', { name: /continue with this wallet/i })).toBeEnabled();
    });

    it('erases only after the confirm step', async () => {
      await mount();
      fireEvent.click(await screen.findByRole('button', { name: /erase this device.s wallet/i }));
      fireEvent.click(screen.getByRole('button', { name: /^erase it$/i }));

      await waitFor(() => expect(mocks.clear).toHaveBeenCalledTimes(1));
    });
  });

  describe('the `exists` screen with no manifest', () => {
    // saveManifest swallows quota/private-mode failures, and localStorage can be
    // cleared while IndexedDB survives — so the vault can outlive its manifest.
    beforeEach(() => {
      mocks.record = FAKE_RECORD;
      mocks.manifest = null;
    });

    it('offers an unlock to rebuild it, not just erase', async () => {
      await mount();
      await screen.findByText(/wallet list was cleared/i);

      expect(screen.getByRole('button', { name: /unlock with this device/i })).toBeEnabled();
    });

    it('rebuilds the manifest and lets the user continue', async () => {
      mocks.passkeyUnlock.mockResolvedValue({ factorId: 'f1', kek: {} });
      mocks.unlockVault.mockResolvedValue({ mnemonic: 'a b c', dek: {} });
      const onComplete = vi.fn();
      await mount({ onComplete });

      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /unlock with this device/i }));
      });

      expect(mocks.saveManifest).toHaveBeenCalledWith({
        accounts: [{ index: 0, address: 'ak_test1234' }],
        activeAddress: 'ak_test1234',
      });

      const cta = await screen.findByRole('button', { name: /continue with this wallet/i });
      expect(cta).toBeEnabled();
      fireEvent.click(cta);
      expect(onComplete).toHaveBeenCalledWith(FAKE_RECORD, 'ak_test1234');
    });

    it('explains a refused passkey in plain words and leaves the unlock retryable', async () => {
      mocks.passkeyUnlock.mockRejectedValue(REFUSED);
      await mount();

      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /unlock with this device/i }));
      });

      expect(await screen.findByText(/passkey check didn’t finish/i)).toBeInTheDocument();
      expect(screen.queryByText(/w3\.org/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /unlock with this device/i })).toBeEnabled();
    });

    it('surfaces a wrong passphrase instead of failing silently', async () => {
      mocks.record = { factors: [{ type: 'passphrase' }] };
      mocks.passphraseUnlock.mockResolvedValue({ factorId: 'f1', kek: {} });
      mocks.unlockVault.mockRejectedValue(new Error('OperationError'));
      await mount();

      const input = await screen.findByPlaceholderText('passphrase');
      fireEvent.change(input, { target: { value: 'wrong' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /unlock with passphrase/i }));
      });

      expect(await screen.findByText(/OperationError/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /unlock with passphrase/i })).toBeEnabled();
    });
  });

  describe('the `exists` screen with no recovery code', () => {
    // Every path persists the vault BEFORE enrolling the mandatory code, so any
    // reload in that window lands here — with a wallet the screen used to call
    // "ready".
    const NO_CODE = { factors: [{ type: 'webauthn-prf' }] };

    beforeEach(() => {
      mocks.record = NO_CODE;
      mocks.manifest = {
        accounts: [{ index: 0, address: 'ak_existing' }], activeAddress: 'ak_existing',
      };
    });

    it('offers to finish setup instead of calling the wallet ready', async () => {
      await mount();

      expect(await screen.findByText(/recovery code was never set up/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /unlock with this device/i })).toBeEnabled();
    });

    it('does not lock the user out of a working wallet over it', async () => {
      const onComplete = vi.fn();
      await mount({ onComplete });

      const cta = await screen.findByRole('button', { name: /continue with this wallet/i });
      expect(cta).toBeEnabled();
      fireEvent.click(cta);
      expect(onComplete).toHaveBeenCalledWith(NO_CODE, 'ak_existing');
    });

    it('enrolls the code on one unlock and finishes with a real address', async () => {
      mocks.passkeyUnlock.mockResolvedValue({ factorId: 'f1', kek: {} });
      mocks.unlockVault.mockResolvedValue({ mnemonic: 'a b c', dek: {} });
      mocks.addRecoveryCodeFactor.mockResolvedValue({ record: NO_CODE, code: 'CODE-1234' });
      const onComplete = vi.fn();
      await mount({ onComplete });

      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /unlock with this device/i }));
      });
      expect(await screen.findByText(/CODE-1234/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: /finish setup/i }));

      // The address must survive to `done`: this screen starts with an empty
      // firstAddr, and onComplete('') is a silent no-op in the caller.
      fireEvent.click(await screen.findByRole('button', { name: /open wallet/i }));
      expect(onComplete).toHaveBeenCalledWith(NO_CODE, 'ak_test1234');
    });

    it('cannot be walked out of while the code is still being enrolled', async () => {
      const enroll = deferred();
      mocks.passkeyUnlock.mockResolvedValue({ factorId: 'f1', kek: {} });
      mocks.unlockVault.mockResolvedValue({ mnemonic: 'a b c', dek: {} });
      mocks.addRecoveryCodeFactor.mockReturnValue(enroll.promise);
      const onComplete = vi.fn();
      await mount({ onComplete });

      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /unlock with this device/i }));
      });

      // Enrollment is mid-write. Leaving now lets the code land in the vault
      // unseen — and hasFactor would then stop this screen ever offering it again.
      const cta = screen.getByRole('button', { name: /continue with this wallet/i });
      expect(cta).toBeDisabled();
      fireEvent.click(cta);
      expect(onComplete).not.toHaveBeenCalled();

      // Erase is the same hazard from the other side: store.clear() racing the
      // enrollment's store.save() resurrects the vault it just erased.
      expect(screen.getByRole('button', { name: /erase this device.s wallet/i })).toBeDisabled();

      await act(async () => {
        enroll.resolve({ record: NO_CODE, code: 'CODE-1234' });
        await enroll.promise;
      });
      expect(await screen.findByText(/CODE-1234/)).toBeInTheDocument();
    });

    it('leaves a fully enrolled wallet alone', async () => {
      mocks.record = FAKE_RECORD;
      await mount();

      await screen.findByRole('button', { name: /continue with this wallet/i });
      expect(screen.queryByText(/recovery code was never set up/i)).not.toBeInTheDocument();
    });
  });

  describe('the passkey create path', () => {
    it('reveals the existing passkey mnemonic in order, and removes it from the DOM when hidden', async () => {
      mocks.createWalletFromPasskey.mockResolvedValue({
        record: FAKE_RECORD, dek: {} as CryptoKey, mnemonic: VALID_MNEMONIC,
      });
      const onComplete = vi.fn();
      await mount({ onComplete });
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });

      expect(await screen.findByText(/your passkey generated this wallet/i)).toBeInTheDocument();
      expect(mocks.addRecoveryCodeFactor).not.toHaveBeenCalled();
      expect(screen.queryByText(/save your recovery code/i)).not.toBeInTheDocument();
      // Hidden until the user asks to see it.
      expect(screen.queryByRole('list', { name: 'Recovery phrase' })).not.toBeInTheDocument();
      expect(screen.queryByText('about')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /reveal/i }));
      const words = within(screen.getByRole('list', { name: 'Recovery phrase' })).getAllByRole('listitem');
      expect(words.map((word) => word.lastElementChild?.textContent).join(' ')).toBe(VALID_MNEMONIC);
      expect(words.map((word) => word.firstElementChild?.textContent)).toEqual(
        Array.from({ length: 12 }, (_, i) => String(i + 1)),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
      expect(screen.queryByRole('list', { name: 'Recovery phrase' })).not.toBeInTheDocument();
      expect(screen.queryByText('about')).not.toBeInTheDocument();
    });

    it('copies the complete phrase, including while its display is hidden', async () => {
      mocks.createWalletFromPasskey.mockResolvedValue({
        record: FAKE_RECORD, dek: {} as CryptoKey, mnemonic: VALID_MNEMONIC,
      });
      const writeText = vi.fn().mockResolvedValue(undefined);
      const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      try {
        await mount({ entry: 'passkey' });
        fireEvent.click(await screen.findByRole('button', { name: 'Copy phrase' }));
        await screen.findByRole('button', { name: 'Copied' });
        expect(writeText).toHaveBeenCalledWith(VALID_MNEMONIC);
        expect(screen.queryByRole('list', { name: 'Recovery phrase' })).not.toBeInTheDocument();
      } finally {
        if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
        else Reflect.deleteProperty(navigator, 'clipboard');
      }
    });

    it('can skip the download and still finish', async () => {
      mocks.createWalletFromPasskey.mockResolvedValue({
        record: FAKE_RECORD, dek: {} as CryptoKey, mnemonic: VALID_MNEMONIC,
      });
      const onComplete = vi.fn();
      await mount({ onComplete });
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });

      fireEvent.click(await screen.findByRole('button', { name: /skip for now/i }));
      expect(screen.queryByRole('list', { name: 'Recovery phrase' })).not.toBeInTheDocument();
      expect(screen.queryByText('about')).not.toBeInTheDocument();
      fireEvent.click(await screen.findByRole('button', { name: /open wallet/i }));
      expect(onComplete).toHaveBeenCalledWith(FAKE_RECORD, 'ak_test1234');
    });

    it('downloads the complete recovery phrase with matching import instructions, then finishes', async () => {
      mocks.createWalletFromPasskey.mockResolvedValue({
        record: FAKE_RECORD, dek: {} as CryptoKey, mnemonic: VALID_MNEMONIC,
      });
      const createObjectURL = vi.fn<typeof URL.createObjectURL>().mockReturnValue('blob:phrase');
      const revokeObjectURL = vi.fn();
      Object.assign(URL, { createObjectURL, revokeObjectURL });
      await mount();
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });

      fireEvent.click(await screen.findByRole('button', { name: /download backup file/i }));
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const file = createObjectURL.mock.calls[0][0] as File;
      const contents = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(file);
      });
      expect(contents).toContain(`Recovery phrase: ${VALID_MNEMONIC}`);
      expect(contents).toContain('choose Import wallet, and enter the recovery phrase');
      expect(contents).not.toContain('Private key:');
      expect(contents).not.toContain('sk_');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:phrase');
      expect(await screen.findByRole('button', { name: /open wallet/i })).toBeInTheDocument();
    });
  });

  describe('the wait while a passkey is created', () => {
    const TWO_PROMPTS = /follow your device’s prompts\. it will ask twice/i;

    it('announces both prompts on the passkey path', async () => {
      const create = deferred();
      mocks.createWalletFromPasskey.mockReturnValue(create.promise);
      await mount({ entry: 'passkey' });

      expect(await screen.findByRole('heading', { name: /creating your passkey/i })).toBeInTheDocument();
      expect(screen.getByText(TWO_PROMPTS)).toBeInTheDocument();
      expect(screen.queryByText(/argon2id/i)).not.toBeInTheDocument();
    });

    it('announces them for device unlock only, not while the phrase wallet is encrypted', async () => {
      const PASSPHRASE_ONLY = { factors: [{ type: 'passphrase' }] };
      const encrypt = deferred();
      const enroll = deferred();
      mocks.importWalletWithDek.mockReturnValue(encrypt.promise);
      mocks.recordMnemonicBackedUp.mockResolvedValue(PASSPHRASE_ONLY);
      mocks.addPasskeyFactor.mockReturnValue(enroll.promise);
      mocks.addRecoveryCodeFactor.mockResolvedValue({ record: PASSPHRASE_ONLY, code: 'CODE-1234' });

      await mount({ entry: 'import' });
      fireEvent.change(await screen.findByPlaceholderText(/word1/), { target: { value: VALID_MNEMONIC } });
      fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
      fireEvent.click(screen.getByRole('button', { name: /generate a strong passphrase/i }));
      const cta = screen.getByRole('button', { name: /create wallet/i });
      await waitFor(() => expect(cta).toBeEnabled(), { timeout: 15000 });
      fireEvent.click(cta);

      expect(await screen.findByText(/argon2id/i)).toBeInTheDocument();
      expect(screen.queryByText(TWO_PROMPTS)).not.toBeInTheDocument();

      await act(async () => { encrypt.resolve({ record: PASSPHRASE_ONLY, dek: {} }); });
      const setUp = await screen.findByRole('button', { name: /set up device unlock/i });
      expect(screen.queryByText(TWO_PROMPTS)).not.toBeInTheDocument();
      await act(async () => { fireEvent.click(setUp); });
      expect(screen.getByText(TWO_PROMPTS)).toBeInTheDocument();

      await act(async () => {
        enroll.resolve({ factors: [...PASSPHRASE_ONLY.factors, { type: 'webauthn-prf' }] });
      });
      expect(await screen.findByText('CODE-1234')).toBeInTheDocument();
    });
  });

  describe('a passkey-derived wallet on `exists`', () => {
    it('is complete without a recovery code', async () => {
      mocks.record = { factors: [{ type: 'webauthn-prf', webauthn: { prfSalt: 'SEED' } }] };
      mocks.manifest = {
        accounts: [{ index: 0, address: 'ak_existing' }], activeAddress: 'ak_existing',
      };
      await mount();

      await screen.findByRole('button', { name: /continue with this wallet/i });
      expect(screen.queryByText(/recovery code was never set up/i)).not.toBeInTheDocument();
    });
  });

  describe('the `choose` step', () => {
    it('surfaces a failed passkey create instead of silently returning', async () => {
      // This message used to be set on a step with no error block.
      mocks.createWalletFromPasskey.mockRejectedValue(new Error('PRF unsupported on this device'));

      await mount();
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });

      expect(await screen.findByText(/PRF unsupported on this device/)).toBeInTheDocument();
      // ...and the user can still act.
      expect(await screen.findByRole('button', { name: /create with a phrase/i })).toBeEnabled();
    });

    it('points to the recovery phrase when the device has no PRF support', async () => {
      mocks.createWalletFromPasskey.mockRejectedValue(new Error(PRF_UNSUPPORTED));

      await mount();
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });

      expect(await screen.findByText(/doesn’t support the passkey feature.*create a wallet with a recovery phrase\.$/))
        .toBeInTheDocument();
      expect(screen.queryByText(/webauthn-prf:/)).not.toBeInTheDocument();
    });

    it('points to the recovery phrase after a refused prompt too', async () => {
      mocks.createWalletFromPasskey.mockRejectedValue(REFUSED);

      await mount();
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });

      expect(await screen.findByText(/passkey check didn’t finish.*create a wallet with a recovery phrase\.$/))
        .toBeInTheDocument();
    });

    it('does not carry a passkey error over onto the phrase path', async () => {
      mocks.createWalletFromPasskey.mockRejectedValue(new Error('PRF unsupported on this device'));

      await mount();
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });
      await screen.findByText(/PRF unsupported on this device/);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /create with a phrase/i }));
      });

      expect(screen.queryByText(/PRF unsupported on this device/)).not.toBeInTheDocument();
    });

    it('does not carry a passkey error over onto the import path either', async () => {
      mocks.createWalletFromPasskey.mockRejectedValue(new Error('PRF unsupported on this device'));

      await mount();
      await act(async () => {
        fireEvent.click(await screen.findByRole('button', { name: /continue with passkey/i }));
      });
      await screen.findByText(/PRF unsupported on this device/);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /import an existing wallet/i }));
      });
      fireEvent.change(screen.getByPlaceholderText(/word1/), { target: { value: VALID_MNEMONIC } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
      });

      // `passphrase` renders the shared error note, so a stale one resurfaces here —
      // two screens on from the path that actually failed.
      expect(screen.queryByText(/PRF unsupported on this device/)).not.toBeInTheDocument();
    });

    it('offers no import path at all in a browser tab, and is still not a dead end', async () => {
      // Import is the installed app's answer to "I already have a wallet"; the
      // web's is Connect, which never sees the secret. Removing a control from a
      // screen that must always offer a way forward is the risk, so this pins
      // both halves: the import route is gone AND both create routes remain.
      mocks.standalone = false;
      await mount();

      expect(screen.queryByRole('button', { name: /import an existing wallet/i })).toBeNull();
      expect(await screen.findByRole('button', { name: /continue with passkey/i })).toBeEnabled();
      expect(screen.getByRole('button', { name: /create with a phrase/i })).toBeEnabled();
    });
  });

  describe('opened from the sign-in card', () => {
    it('falls back to a recovery phrase when the passkey create fails', async () => {
      // The error points to a recovery phrase, and the modal behind this flow has
      // no phrase option of its own (#730).
      mocks.standalone = false;
      mocks.createWalletFromPasskey.mockRejectedValue(new Error('PRF unsupported on this device'));

      await mount({ entry: 'passkey', onCancel: vi.fn() });

      expect(await screen.findByText(/PRF unsupported on this device/)).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /create with a phrase/i }));
      });
      expect(screen.getByRole('heading', { name: /write down your recovery phrase/i })).toBeInTheDocument();
    });

    it('opens straight onto a new phrase with the `phrase` entry', async () => {
      // A device that can't create a passkey: the card's tap was the choice.
      mocks.standalone = false;
      await mount({ entry: 'phrase', onCancel: vi.fn() });

      expect(await screen.findByRole('heading', { name: /write down your recovery phrase/i })).toBeInTheDocument();
      expect(mocks.createWalletFromPasskey).not.toHaveBeenCalled();
    });

    it('backs out of the new phrase to the modal that opened it', async () => {
      const onCancel = vi.fn();
      await mount({ entry: 'phrase', onCancel });
      await screen.findByRole('heading', { name: /write down your recovery phrase/i });

      fireEvent.click(screen.getByRole('button', { name: /back/i }));
      expect(onCancel).toHaveBeenCalled();
    });
  });
});
