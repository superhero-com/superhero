import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Copy } from 'lucide-react';

import Identicon from '@/components/Identicon';
import { copyToClipboard, formatAddress } from '@/utils/address';
import { shortenNpub } from '../utils/formatters';

const ChatAddress = ({ value, label }: { value: string; label: string }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<boolean>();
  useEffect(() => {
    if (copied == null) return undefined;
    const timer = window.setTimeout(() => setCopied(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      title={value}
      aria-label={`${t('common.buttons.copy')} ${value}`}
      className="chat-dm-address"
      dir="ltr"
      onClick={async () => setCopied(await copyToClipboard(value))}
    >
      <span className={copied === false ? 'sr-only' : 'truncate'}>{label}</span>
      {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
      <span role="status" className={copied === false ? 'truncate' : 'sr-only'}>
        {copied != null && t(copied ? 'common.buttons.copied' : 'common.addressCopyFailed')}
      </span>
    </button>
  );
};

export const DmThreadHeader = ({ name, npub, wallet }: {
  name?: string; npub: string; wallet?: string;
}) => {
  const hasName = name && name !== shortenNpub(npub) && name !== npub;
  const account = wallet && (
    <ChatAddress key={wallet} value={wallet} label={formatAddress(wallet, 6)} />
  );
  const nostr = <ChatAddress key={npub} value={npub} label={shortenNpub(npub)} />;
  return (
    <header className="chat-thread-header">
      <Link to="/chat" className="chat-header-button chat-back" aria-label="Back to chat">
        <ArrowLeft className="h-5 w-5" />
      </Link>
      <Identicon address={wallet || npub} size={42} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-base font-semibold text-foreground" dir="auto">
          {hasName ? <span title={name}>{name}</span> : account || nostr}
        </div>
        <div className="chat-dm-details">
          {hasName && account}
          {hasName || account ? nostr : 'Direct message'}
        </div>
      </div>
    </header>
  );
};
