import {
  useEffect, useId, useState, type FormEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ChatKeyError, decryptChatKey } from '@/features/chat/identity/chat-key-crypto';
import { mountChatPasswordPrompt, type ChatPasswordRequest } from '@/features/chat/identity/chat-key-prompt';
import { shortNpub } from '@/features/chat/identity/recovery-file';

const PasswordForm = ({ request, onDone }: {
  request: ChatPasswordRequest; onDone: () => void;
}) => {
  const { t } = useTranslation('common');
  const id = useId();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError('');
    try {
      request.resolve(await decryptChatKey(request.key.ncryptsec, password));
      onDone();
    } catch (cause) {
      setPassword('');
      setBusy(false);
      setError(cause instanceof ChatKeyError && cause.reason === 'wrong-password' ? 'wrongPassword' : 'damaged');
    }
  };

  return (
    <form className="chat-setup-form" onSubmit={submit}>
      <div className="chat-field">
        <Label htmlFor={id}>{t('chatKey.password')}</Label>
        <Input
          id={id}
          type="password"
          autoComplete="current-password"
          autoCapitalize="none"
          value={password}
          disabled={busy}
          aria-invalid={!!error}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error && <p role="alert" className="chat-setup-error">{t(`chatKey.${error}`)}</p>}
      </div>
      <button type="submit" className="chat-setup-main" disabled={busy || !password}>
        {t(busy ? 'chatKey.unlocking' : 'chatKey.unlock')}
      </button>
    </form>
  );
};

/** Answers every request for the password of a stored chat key. */
export const ChatPasswordDialog = ({ address }: { address?: string }) => {
  const { t } = useTranslation('common');
  const [request, setRequest] = useState<ChatPasswordRequest | null>(null);

  useEffect(() => mountChatPasswordPrompt(setRequest), []);
  // Settles the request when it is replaced, closed or answered; the first answer counts.
  useEffect(() => () => request?.cancel(), [request]);

  const current = request && request.key.address === address ? request : null;
  useEffect(() => { if (request && !current) setRequest(null); }, [request, current]);

  return (
    <Dialog open={!!current} onOpenChange={(open) => { if (!open) setRequest(null); }}>
      {current && (
        <DialogContent className="chat-dialog max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('chatKey.unlock')}</DialogTitle>
            <DialogDescription><bdi>{shortNpub(current.key.npub)}</bdi></DialogDescription>
          </DialogHeader>
          <PasswordForm key={current.id} request={current} onDone={() => setRequest(null)} />
        </DialogContent>
      )}
    </Dialog>
  );
};
