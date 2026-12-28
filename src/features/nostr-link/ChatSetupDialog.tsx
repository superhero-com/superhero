import {
  useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent,
} from 'react';
import { useSetAtom } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import { Download, FileKey2, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/generated/core/ApiError';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { roomsQueryKeys } from '@/features/chat/api/rooms-query-keys';
import type { UserKeys } from '@/features/chat/core/types';
import { ChatKeyError, decryptChatKey, encryptChatKey } from '@/features/chat/identity/chat-key-crypto';
import { saveChatKey, type ChatKeyOrigin, type StoredChatKey } from '@/features/chat/identity/chat-key-store';
import {
  buildRecoveryFile, downloadRecoveryFile, MAX_RECOVERY_FILE_BYTES, parseRecovery, shortNpub,
  type RecoveredKey,
} from '@/features/chat/identity/recovery-file';
import { generateKeys } from '@/features/chat/nostr/crypto';
import { startRoomSession } from '@/features/chat/session/room-session';
import { useAeSdk } from '@/hooks/useAeSdk';
import {
  ChatSetupError, checkChatKey, linkChatKey, walletForKey, type ChatSetupProblem,
} from './chat-setup';
import { NewPasswordFields } from './NewPasswordFields';
import {
  nostrLinkAtom, nostrLinksAtom, nostrLinkStatusAtom, type ChatSetupStep,
} from './state';
import '@/features/chat/chat-layout.scss';

const PROBLEMS: Record<Exclude<ChatSetupProblem, 'different-key'>, string> = {
  'check-failed': 'chatKey.checkFailed',
  'other-wallet': 'chatKey.otherWallet',
  'already-here': 'chatKey.alreadyHere',
  'no-wallet': 'chatKey.noWallet',
};

/** The key being set up. It lives in this dialog only, until chat opens with it. */
interface PendingKey {
  keys: UserKeys;
  ncryptsec: string;
  origin: ChatKeyOrigin;
}

type Failure = { text: string } | null;

const rejectedInWallet = (error: unknown): boolean => {
  const { name = '', message = '' } = (error ?? {}) as Partial<Error>;
  return name === 'RpcRejectedByUserError' || /reject|cancel|denied/i.test(message);
};

export interface ChatSetupDialogProps {
  /** The active wallet. */
  address: string;
  step: ChatSetupStep;
  /** The key saved here that still has to be linked. */
  stored: StoredChatKey | null;
  /** The chat account this wallet is linked to, if any. */
  linkedNpub: string | null;
  /** Import for whichever wallet the key belongs to, not only the active one. */
  anyWallet?: boolean;
  onStep: (step: ChatSetupStep) => void;
  onClose: () => void;
}

const ChatSetupDialog = ({
  address, step, stored, linkedNpub, anyWallet = false, onStep, onClose,
}: ChatSetupDialogProps) => {
  const { t } = useTranslation('common');
  const id = useId();
  const { signAddressLink, isActiveAccount } = useAeSdk();
  const queryClient = useQueryClient();
  const setLink = useSetAtom(nostrLinkAtom);
  const setLinks = useSetAtom(nostrLinksAtom);
  const setStatus = useSetAtom(nostrLinkStatusAtom);

  const [busy, setBusy] = useState<'key' | 'wallet' | null>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [password, setPassword] = useState('');
  const [passwordOk, setPasswordOk] = useState(false);
  const [pending, setPending] = useState<PendingKey | null>(null);
  const [fileSaved, setFileSaved] = useState(false);
  const [pasted, setPasted] = useState('');
  const [found, setFound] = useState<RecoveredKey | null>(null);

  // A closed dialog must not act on work that finishes later.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const describe = useCallback((error: unknown): string => {
    if (error instanceof ChatKeyError) {
      return t(error.reason === 'wrong-password' ? 'chatKey.wrongPassword' : 'chatKey.damaged');
    }
    if (error instanceof ChatSetupError) {
      if (error.problem === 'different-key') return t('chatKey.differentKey', { npub: shortNpub(error.npub!) });
      return t(PROBLEMS[error.problem]);
    }
    if (error instanceof ApiError) return t('chatKey.linkFailed');
    return t(rejectedInWallet(error) ? 'chatKey.notSigned' : 'chatKey.failed');
  }, [t]);

  /** Runs one step, showing what went wrong in place. */
  const run = async (kind: 'key' | 'wallet', work: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      if (open.current) setFailure({ text: describe(error) });
    } finally {
      if (open.current) setBusy(null);
    }
  };

  /** The wallet and the key belong together now: open chat with it. */
  const finish = ({ keys }: Pick<PendingKey, 'keys'>) => {
    queryClient.invalidateQueries({ queryKey: roomsQueryKeys.list(address) });
    if (!isActiveAccount(address)) return;
    setLink({ address, npub: keys.npub });
    setStatus('linked');
    if (!open.current) return;
    startRoomSession(address, keys);
    onClose();
  };

  const save = (key: PendingKey, wallet = address) => saveChatKey({
    address: wallet,
    ncryptsec: key.ncryptsec,
    npub: key.keys.npub,
    origin: key.origin,
    createdAt: Date.now(),
  });

  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!passwordOk) return;
    run('key', async () => {
      const keys = generateKeys();
      const ncryptsec = await encryptChatKey(keys, password);
      if (!open.current) return;
      setPassword('');
      setPending({ keys, ncryptsec, origin: 'created' });
    });
  };

  const download = () => {
    if (!pending) return;
    downloadRecoveryFile(pending.keys.npub, buildRecoveryFile(
      { address, npub: pending.keys.npub, ncryptsec: pending.ncryptsec },
      {
        title: t('chatKey.fileTitle'),
        hint: t('chatKey.fileHint'),
        wallet: t('chatKey.fileWallet'),
        chat: t('chatKey.fileAccount'),
      },
    ));
    setFileSaved(true);
  };

  const linkCreated = () => {
    if (!pending || !fileSaved) return;
    run('wallet', async () => {
      // Checked first: another tab may have linked this wallet while this one was open.
      const linked = await checkChatKey(address, pending.keys);
      // Saved before the wallet signs, so a link never points at a key that is nowhere.
      await save(pending);
      if (!linked) await linkChatKey(address, pending.keys, signAddressLink);
      finish(pending);
    });
  };

  const linkStored = (event: FormEvent) => {
    event.preventDefault();
    if (!stored || !password) return;
    run('wallet', async () => {
      const keys = await decryptChatKey(stored.ncryptsec, password);
      if (!open.current) return;
      if (!await checkChatKey(address, keys)) await linkChatKey(address, keys, signAddressLink);
      finish({ keys });
    });
  };

  const read = (text: string) => {
    const key = parseRecovery(text);
    setFailure(!key && text.trim() ? { text: t('chatKey.noKey') } : null);
    if (!key) return;
    // A pasted secret leaves the page as soon as it has been read.
    setPasted('');
    setPassword('');
    if (key.type === 'plain' && linkedNpub && key.keys.npub !== linkedNpub) {
      setFailure({ text: t('chatKey.differentKey', { npub: shortNpub(linkedNpub) }) });
      return;
    }
    setFound(key);
  };

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_RECOVERY_FILE_BYTES) setFailure({ text: t('chatKey.noKey') });
    else {
      const text = await file.text().catch(() => ' ');
      if (open.current) read(text || ' ');
    }
    // Lets the same file be picked again.
    input.value = '';
  };

  const importKey = (event: FormEvent) => {
    event.preventDefault();
    if (!found || (found.type === 'plain' ? !passwordOk : !password)) return;
    run('key', async () => {
      const keys = found.type === 'plain' ? found.keys : await decryptChatKey(found.ncryptsec, password);
      const wallet = anyWallet ? await walletForKey(address, keys) : address;
      const linked = await checkChatKey(wallet, keys);
      const key: PendingKey = {
        keys,
        ncryptsec: found.type === 'plain' ? await encryptChatKey(keys, password) : found.ncryptsec,
        origin: 'imported',
      };
      if (!open.current) return;
      // Kept only once it is this wallet's key, so a refused import leaves nothing behind.
      if (!linked) {
        setBusy('wallet');
        await linkChatKey(wallet, keys, signAddressLink);
      }
      await save(key, wallet);
      if (wallet === address) finish(key);
      else {
        setLinks((links) => ({ ...links, [wallet]: keys.npub }));
        if (open.current) onClose();
      }
    });
  };

  const waiting = (
    <p className="chat-setup-wait" role="status">
      <Loader2 aria-hidden />
      {t('chatKey.confirmInWallet')}
    </p>
  );
  const failed = failure && <p role="alert" className="chat-setup-error">{failure.text}</p>;

  const passwordField = (
    <div className="chat-field">
      <Label htmlFor={`${id}-password`}>{t(step === 'import' ? 'chatKey.filePassword' : 'chatKey.password')}</Label>
      <Input
        id={`${id}-password`}
        type="password"
        autoComplete="current-password"
        autoCapitalize="none"
        value={password}
        disabled={!!busy}
        onChange={(event) => setPassword(event.target.value)}
      />
    </div>
  );

  let title = t('chatKey.create');
  let about = t('chatKey.createHint');
  let body = (
    <form className="chat-setup-form" onSubmit={create}>
      <NewPasswordFields value={password} onChange={setPassword} onValid={setPasswordOk} />
      {failed}
      <button type="submit" className="chat-setup-main" disabled={!passwordOk || !!busy}>
        {t(busy ? 'chatKey.creating' : 'chatKey.continue')}
      </button>
    </form>
  );

  if (step === 'create' && pending) {
    title = t('chatKey.saveFile');
    about = t('chatKey.saveFileHint');
    body = (
      <div className="chat-setup-form">
        <p className="chat-setup-file">
          <FileKey2 aria-hidden />
          <bdi>{shortNpub(pending.keys.npub)}</bdi>
        </p>
        <button type="button" className={fileSaved ? 'chat-setup-second' : 'chat-setup-main'} onClick={download}>
          <Download aria-hidden />
          {t('chatKey.download')}
        </button>
        <div className="chat-setup-check">
          <Checkbox
            id={`${id}-saved`}
            checked={fileSaved}
            disabled={!!busy}
            onCheckedChange={(checked) => setFileSaved(checked === true)}
          />
          <Label htmlFor={`${id}-saved`}>{t('chatKey.fileSaved')}</Label>
        </div>
        {failed}
        {busy ? waiting : (
          <button type="button" className={fileSaved ? 'chat-setup-main' : 'chat-setup-second'} disabled={!fileSaved} onClick={linkCreated}>
            {t('chatKey.linkWallet')}
          </button>
        )}
      </div>
    );
  }

  if (step === 'link') {
    title = t('chatKey.finish');
    about = t('chatKey.notLinked');
    body = (
      <form className="chat-setup-form" onSubmit={linkStored}>
        {stored && <bdi className="chat-setup-key">{shortNpub(stored.npub)}</bdi>}
        {passwordField}
        {failed}
        {busy ? waiting : (
          <button type="submit" className="chat-setup-main" disabled={!password}>{t('chatKey.linkWallet')}</button>
        )}
        <button type="button" className="chat-setup-second" disabled={!!busy} onClick={() => onStep('import')}>
          {t('chatKey.useAnother')}
        </button>
      </form>
    );
  }

  if (step === 'import') {
    title = t('chatKey.import');
    about = linkedNpub
      ? t('chatKey.importLinkedHint', { npub: shortNpub(linkedNpub) })
      : t('chatKey.importHint');
    body = found ? (
      <form className="chat-setup-form" onSubmit={importKey}>
        <p className="chat-setup-file">
          <FileKey2 aria-hidden />
          <bdi>{found.type === 'plain' ? shortNpub(found.keys.npub) : t('chatKey.keyFound')}</bdi>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => { setFound(null); setPassword(''); setFailure(null); }}
          >
            {t('chatKey.change')}
          </button>
        </p>
        {found.type === 'plain'
          ? <NewPasswordFields value={password} onChange={setPassword} onValid={setPasswordOk} />
          : passwordField}
        {failed}
        {busy === 'wallet' ? waiting : (
          <button
            type="submit"
            className="chat-setup-main"
            disabled={!!busy || (found.type === 'plain' ? !passwordOk : !password)}
          >
            {t(busy ? 'chatKey.importing' : 'chatKey.importKey')}
          </button>
        )}
      </form>
    ) : (
      <div className="chat-setup-form">
        <label className="chat-setup-main chat-setup-pick" htmlFor={`${id}-file`}>
          <input id={`${id}-file`} type="file" accept=".txt,text/plain" onChange={readFile} />
          <FileKey2 aria-hidden />
          {t('chatKey.chooseFile')}
        </label>
        <div className="chat-field">
          <Label htmlFor={`${id}-paste`}>{t('chatKey.paste')}</Label>
          <Textarea
            id={`${id}-paste`}
            dir="ltr"
            rows={3}
            value={pasted}
            placeholder="ncryptsec1… / nsec1…"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => { setPasted(event.target.value); read(event.target.value); }}
          />
        </div>
        {failed}
      </div>
    );
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        overlayClassName="z-[1199]"
        className="chat-dialog chat-setup-dialog z-[1200] max-w-md"
        // A stray tap must not throw away a new key; Close and Esc still work.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{about}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
};

export default ChatSetupDialog;
