import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { assessPassphrase, loadPassphraseEstimator } from '@/features/wallet/passphrase';

interface NewPasswordFieldsProps {
  value: string;
  onChange: (value: string) => void;
  /** Reports whether the password is strong enough and typed the same twice. */
  onValid: (valid: boolean) => void;
}

/** A new chat password, held to the same strength as a wallet passphrase. */
export const NewPasswordFields = ({ value, onChange, onValid }: NewPasswordFieldsProps) => {
  const { t } = useTranslation('common');
  const id = useId();
  const [repeat, setRepeat] = useState('');
  // The estimator keeps its own state; this only renders again once it has loaded or failed.
  const [, setLoads] = useState(0);
  const load = () => {
    loadPassphraseEstimator().catch(() => {}).finally(() => setLoads((count) => count + 1));
  };
  useEffect(load, []);

  const strength = assessPassphrase(value);
  const valid = strength.ok && value === repeat;
  useEffect(() => { onValid(valid); }, [onValid, valid]);

  let hint = 'passwordHint';
  if (value && strength.pending) hint = 'passwordChecking';
  else if (value && strength.failed) hint = 'passwordCheckFailed';
  else if (value && !strength.ok) hint = 'passwordWeak';
  else if (value) hint = 'passwordStrong';

  return (
    <>
      <div className="chat-field">
        <Label htmlFor={`${id}-new`}>{t('chatKey.newPassword')}</Label>
        <Input
          id={`${id}-new`}
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          value={value}
          aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(event.target.value)}
        />
        <p id={`${id}-hint`} className="chat-field-hint" data-ok={strength.ok} aria-live="polite">
          {t(`chatKey.${hint}`)}
          {strength.failed && <button type="button" onClick={load}>{t('chatKey.retry')}</button>}
        </p>
      </div>
      <div className="chat-field">
        <Label htmlFor={`${id}-repeat`}>{t('chatKey.repeatPassword')}</Label>
        <Input
          id={`${id}-repeat`}
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          value={repeat}
          aria-invalid={!!repeat && repeat !== value}
          aria-describedby={`${id}-match`}
          onChange={(event) => setRepeat(event.target.value)}
        />
        <p id={`${id}-match`} className="chat-field-hint" aria-live="polite">
          {repeat && repeat !== value ? t('chatKey.passwordMismatch') : ''}
        </p>
      </div>
    </>
  );
};
