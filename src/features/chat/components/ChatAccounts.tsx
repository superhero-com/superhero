import { lazy, Suspense, useState } from 'react';
import { useSetAtom } from 'jotai';
import { ChevronDown, ChevronLeft, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AddressAvatar from '@/components/AddressAvatar';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { AccountRow, ChatText, WalletText } from '@/features/accounts/AccountRow';
import { SwitchStatus } from '@/features/accounts/SwitchStatus';
import { chatSetupForAtom } from '@/features/nostr-link/state';
import { useChatAccounts } from '../hooks/useChatAccounts';
import '@/features/accounts/accounts.css';

const ChatSetupDialog = lazy(() => import('@/features/nostr-link/ChatSetupDialog'));

/** Which chat account is open, and the way to the others. */
export const ChatAccounts = ({ address }: { address: string }) => {
  const { t } = useTranslation('common');
  const setSetup = useSetAtom(chatSetupForAtom);
  const [view, setView] = useState<'list' | 'add' | 'import' | null>(null);
  const [picked, setPicked] = useState<string>();
  const {
    accounts, withChat, withoutChat, activeAccount, pending, problem, switchTo,
  } = useChatAccounts();
  const wallet = withoutChat.find((account) => account.address === picked) ?? withoutChat[0];

  // The wallet has to sign, so it becomes the active one first.
  const create = async () => {
    setSetup(wallet.address);
    if (await switchTo(wallet)) setView(null);
    else setSetup(null);
  };

  return (
    <>
      <button type="button" className="chat-account" aria-haspopup="dialog" onClick={() => setView('list')}>
        <AddressAvatar address={address} size={36} />
        <span className="account-row__text"><ChatText address={address} /></span>
        <span className="sr-only">{t('chatAccounts.title')}</span>
        <ChevronDown size={20} aria-hidden="true" />
      </button>

      {view === 'import' && (
        <Suspense fallback={null}>
          <ChatSetupDialog
            address={address}
            step="import"
            stored={null}
            linkedNpub={null}
            anyWallet
            onStep={() => {}}
            onClose={() => setView('list')}
          />
        </Suspense>
      )}

      <Dialog open={view === 'list' || view === 'add'} onOpenChange={(open) => { if (!open) setView(null); }}>
        <DialogContent overlayClassName="z-[1199]" className="account-sheet" aria-describedby={undefined}>
          {view === 'add' ? (
            <>
              <div className="account-sheet__head">
                <button type="button" aria-label={t('chatAccounts.back')} onClick={() => setView('list')}>
                  <ChevronLeft size={22} aria-hidden="true" />
                </button>
                <DialogTitle className="text-xl">{t('chatAccounts.add')}</DialogTitle>
              </div>
              {wallet && (
                <>
                  <p className="account-sheet__label">{t('chatAccounts.pickWallet')}</p>
                  <ul>
                    {withoutChat.map((account) => (
                      <AccountRow
                        key={account.address}
                        address={account.address}
                        active={account === wallet}
                        pending={account.address === pending}
                        disabled={!!pending}
                        onSelect={() => setPicked(account.address)}
                      >
                        <WalletText account={account} chat={false} />
                      </AccountRow>
                    ))}
                  </ul>
                </>
              )}
              <div className="account-sheet__actions">
                {wallet && (
                  <button type="button" className="chat-setup-main" disabled={!!pending} onClick={create}>
                    {t('chatKey.create')}
                  </button>
                )}
                <button
                  type="button"
                  className={wallet ? 'chat-setup-second' : 'chat-setup-main'}
                  disabled={!!pending}
                  onClick={() => setView('import')}
                >
                  {t('chatKey.import')}
                </button>
              </div>
            </>
          ) : (
            <>
              <DialogTitle className="text-xl">{t('chatAccounts.title')}</DialogTitle>
              {withChat.length > 0 && (
                <ul>
                  {withChat.map((account) => (
                    <AccountRow
                      key={account.address}
                      address={account.address}
                      active={account.address === activeAccount}
                      pending={account.address === pending}
                      disabled={!!pending}
                      onSelect={async () => { if (await switchTo(account)) setView(null); }}
                    >
                      <ChatText address={account.address} />
                    </AccountRow>
                  ))}
                </ul>
              )}
              <button type="button" className="account-add" disabled={!!pending} onClick={() => setView('add')}>
                <span><Plus size={20} aria-hidden="true" /></span>
                {t('chatAccounts.add')}
              </button>
            </>
          )}
          <SwitchStatus accounts={accounts} pending={pending} problem={problem} />
        </DialogContent>
      </Dialog>
    </>
  );
};
