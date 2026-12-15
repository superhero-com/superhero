import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy } from 'lucide-react';
import { copyToClipboard } from '@/utils/address';

interface AddressCopyChipProps {
  address: string;
  className?: string;
}

/**
 * Client requirement: every character must be visible at every screen size.
 * Wrap long addresses rather than clipping or relying on a tooltip/clipboard.
 */
const AddressCopyChip = ({ address, className = '' }: AddressCopyChipProps) => {
  const { t } = useTranslation('common');
  const [feedback, setFeedback] = useState<{ address: string; copied: boolean }>();
  const attempt = useRef(0);
  const result = feedback?.address === address ? feedback : undefined;
  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(undefined), 2500);
    return () => clearTimeout(timer);
  }, [feedback]);

  const onCopy = async () => {
    attempt.current += 1;
    const id = attempt.current;
    const copied = await copyToClipboard(address).catch(() => false);
    if (attempt.current === id) setFeedback({ address, copied });
  };

  return (
    <>
      <button
        type="button"
        onClick={onCopy}
        title={address}
        aria-label={t('titles.copyAddress')}
        data-testid="profile-address-chip"
        className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-xl border border-solid border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] leading-relaxed text-white/70 transition-colors hover:border-white/25 hover:bg-white/[0.08] focus:outline-none focus-visible:border-white/25 md:text-[11px] ${className}`}
      >
        <span dir="ltr" className="min-w-0 whitespace-normal [overflow-wrap:anywhere] text-left tabular-nums">{address}</span>
        {result?.copied
          ? <Check className="h-3.5 w-3.5 shrink-0 text-[var(--neon-teal)]" aria-hidden />
          : <Copy className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />}
      </button>
      {result && (
        <span className={result.copied ? 'text-xs text-[var(--neon-teal)]' : 'text-xs text-red-300'} role="status">
          {t(result.copied ? 'addressCopied' : 'addressCopyFailed')}
        </span>
      )}
    </>
  );
};

export default AddressCopyChip;
