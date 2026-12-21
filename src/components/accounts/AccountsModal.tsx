import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft, Copy, Eye, KeyRound, LogOut, Plus, TriangleAlert, X,
} from 'lucide-react';
import { useAeSdk } from '@/hooks/useAeSdk';
import { copyToClipboard } from '@/utils/address';
import { useWalletConnect } from '@/hooks/useWalletConnect';
import { useDeviceAccounts } from '@/features/wallet/useDeviceAccounts';
import { AccountLine, useAccountName } from './AccountLine';

export type AccountsView = 'list' | 'add' | 'export' | 'logout';

type Props = {
  onClose: () => void;
  initialView?: AccountsView;
};

const rowClass = [
  'flex w-full min-h-12 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium',
  'text-[var(--standard-font-color)] bg-transparent border-0 cursor-pointer transition-colors hover:bg-white/[0.06]',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5d88ff] disabled:opacity-50 disabled:cursor-default',
].join(' ');

const primaryClass = [
  'w-full min-h-11 rounded-full border-0 bg-[#1161FE] px-4 text-sm font-semibold text-white',
  'cursor-pointer hover:bg-[#0e50d8] disabled:opacity-50 disabled:cursor-default',
].join(' ');

const secondaryClass = [
  'w-full min-h-11 rounded-full border border-solid border-white/15 bg-transparent px-4 text-sm font-semibold',
  'text-[var(--standard-font-color)] cursor-pointer hover:bg-white/[0.06]',
].join(' ');

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isCancel = (e: unknown) => /cancel/i.test(errorText(e)) || (e as DOMException)?.name === 'NotAllowedError';

/**
 * Accounts: switch, add, export the recovery phrase, log out.
 *
 * Accounts of this device's wallet all come from one recovery phrase, so one
 * export covers all of them, and taking one off this device loses nothing: adding
 * an account brings it back. An extension or wallet app connection has its own
 * account list, so this shows that one account and leaves switching to the app.
 */
const AccountsModal = ({ onClose, initialView = 'list' }: Props) => {
  const { t } = useTranslation('common');
  const { activeAccount } = useAeSdk();
  const { disconnectWallet } = useWalletConnect();
  const {
    accounts, isDeviceWallet, switchTo, addAccount, revealPhrase, removeAccount,
  } = useDeviceAccounts();
  const [view, setView] = useState<AccountsView>(initialView);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [phrase, setPhrase] = useState('');
  const [copied, setCopied] = useState(false);
  const activeLabel = accounts.find((a) => a.address === activeAccount)?.label;
  const activeName = useAccountName(activeAccount || '', activeLabel);

  // The phrase lives only while this screen shows it.
  useEffect(() => {
    if (view !== 'export') setPhrase('');
    setError('');
    setCopied(false);
  }, [view]);
  useEffect(() => () => setPhrase(''), []);

  if (!activeAccount) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (!isCancel(e)) setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const logOutOfWallet = async () => {
    await disconnectWallet();
    onClose();
    window.location.reload();
  };

  const title = {
    list: t('accounts.title'),
    add: t('accounts.addTitle'),
    export: t('accounts.exportTitle'),
    logout: t('accounts.logoutTitle', { name: activeName }),
  }[view];

  const back = view !== 'list' && (
    <button type="button" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full border-0 bg-transparent text-[var(--standard-font-color)] cursor-pointer hover:bg-white/10" onClick={() => setView('list')} aria-label={t('labels.back')}>
      <ArrowLeft className="h-5 w-5" />
    </button>
  );

  const listed = isDeviceWallet ? accounts : [{ address: activeAccount, label: '', index: 0 }];
  const canRemove = isDeviceWallet && accounts.length > 1;

  return (
    <div className="flex max-h-[80vh] flex-col gap-4 overflow-y-auto text-[var(--standard-font-color)]">
      <div className="flex items-center gap-2">
        {back}
        <h2 className="m-0 flex-1 text-lg font-semibold">{title}</h2>
        <button
          type="button"
          className="-mr-2 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--light-font-color)] hover:bg-white/10"
          onClick={onClose}
          aria-label={t('buttons.close')}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {view === 'list' && (
        <>
          <p className="m-0 text-xs text-[var(--light-font-color)]">
            {isDeviceWallet ? t('accounts.tapToSwitch') : t('accounts.externalWallet')}
          </p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={t('accounts.title')}>
            {listed.map((account) => {
              const active = account.address === activeAccount;
              return (
                <li key={account.address}>
                  <button
                    type="button"
                    className={`${rowClass} ${active ? 'bg-white/[0.08]' : ''}`}
                    aria-current={active ? 'true' : undefined}
                    disabled={busy}
                    onClick={() => (active ? onClose() : run(async () => {
                      await switchTo(account.address);
                      onClose();
                    }))}
                  >
                    <AccountLine address={account.address} label={account.label} active={active} className="flex-1" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="h-px bg-white/10" />
          <div className="flex flex-col gap-1">
            {isDeviceWallet && (
              <button type="button" className={rowClass} onClick={() => setView('add')} disabled={busy}>
                <Plus className="h-5 w-5 shrink-0" aria-hidden="true" />
                {t('accounts.add')}
              </button>
            )}
            {isDeviceWallet && (
              <button type="button" className={rowClass} onClick={() => setView('export')} disabled={busy}>
                <KeyRound className="h-5 w-5 shrink-0" aria-hidden="true" />
                {t('accounts.export')}
              </button>
            )}
            <button type="button" className={`${rowClass} text-rose-400`} onClick={() => setView('logout')} disabled={busy}>
              <LogOut className="h-5 w-5 shrink-0" aria-hidden="true" />
              {t('accounts.logoutOf', { name: activeName })}
            </button>
          </div>
        </>
      )}

      {view === 'add' && (
        <>
          <p className="m-0 text-sm text-[var(--light-font-color)]">{t('accounts.addBody')}</p>
          <button
            type="button"
            className={primaryClass}
            disabled={busy}
            onClick={() => run(async () => {
              await addAccount();
              onClose();
            })}
          >
            {busy ? t('accounts.adding') : t('accounts.addConfirm')}
          </button>
          <p className="m-0 text-xs text-[var(--light-font-color)]">{t('accounts.keysStay')}</p>
        </>
      )}

      {view === 'export' && (
        <>
          <div className="flex gap-2 rounded-xl border border-solid border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
            <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('accounts.exportWarning')}</span>
          </div>
          <p className="m-0 text-sm text-[var(--light-font-color)]">{t('accounts.exportBody')}</p>
          {phrase ? (
            <>
              <ol className="m-0 grid list-none grid-cols-3 gap-2 p-0" aria-label={t('accounts.exportTitle')}>
                {phrase.split(' ').map((word, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <li key={i} className="rounded-lg border border-solid border-white/10 bg-white/[0.04] px-2 py-1.5 font-mono text-xs">
                    <span className="mr-1 text-white/40">{i + 1}</span>
                    {word}
                  </li>
                ))}
              </ol>
              <button
                type="button"
                className={secondaryClass}
                onClick={async () => {
                  if (await copyToClipboard(phrase)) setCopied(true);
                }}
              >
                <Copy className="mr-2 inline h-4 w-4" aria-hidden="true" />
                {copied ? t('accounts.copied') : t('accounts.copyPhrase')}
              </button>
              <button type="button" className={primaryClass} onClick={() => setPhrase('')}>
                {t('accounts.hidePhrase')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={primaryClass}
              disabled={busy}
              onClick={() => run(async () => { setPhrase(await revealPhrase()); })}
            >
              <Eye className="mr-2 inline h-4 w-4" aria-hidden="true" />
              {t('accounts.reveal')}
            </button>
          )}
        </>
      )}

      {view === 'logout' && (
        <>
          <p className="m-0 text-sm text-[var(--light-font-color)]">
            {canRemove ? t('accounts.removeBody') : t('accounts.logoutBody')}
          </p>
          {canRemove && (
            <button
              type="button"
              className={primaryClass}
              disabled={busy}
              onClick={() => run(async () => {
                await removeAccount(activeAccount);
                onClose();
              })}
            >
              {t('accounts.removeConfirm')}
            </button>
          )}
          {!canRemove && isDeviceWallet && (
            <button type="button" className={primaryClass} onClick={() => setView('export')}>
              {t('accounts.exportFirst')}
            </button>
          )}
          <button
            type="button"
            className={`${secondaryClass} border-rose-400/50 text-rose-400`}
            disabled={busy}
            onClick={() => run(logOutOfWallet)}
          >
            {canRemove ? t('accounts.logoutAll') : t('buttons.disconnect')}
          </button>
          <button type="button" className={secondaryClass} onClick={() => setView('list')}>
            {t('buttons.cancel')}
          </button>
        </>
      )}

      {error && <p className="m-0 text-sm text-rose-400" role="alert">{error}</p>}
    </div>
  );
};

export default AccountsModal;
