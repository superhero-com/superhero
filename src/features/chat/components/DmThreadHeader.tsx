/**
 * DM thread header — avatar + display name + shortened npub, with a back link.
 * Web analogue of the app's `chat-header.tsx`.
 */
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

import Identicon from '@/components/Identicon';
import { shortenNpub } from '../utils/formatters';

export const DmThreadHeader = ({ name, npub, seed }: {
  name: string; npub: string; seed?: string;
}) => (
  <header className="chat-thread-header">
    <Link
      to="/chat"
      className="chat-header-button chat-back"
      aria-label="Back to chat"
    >
      <ArrowLeft className="h-5 w-5" />
    </Link>
    <Identicon address={seed || npub} size={42} />
    <div className="min-w-0 flex-1">
      <div className="truncate text-base font-semibold text-foreground">{name}</div>
      <div className="truncate text-xs text-muted-foreground">{name === shortenNpub(npub) ? 'Direct message' : shortenNpub(npub)}</div>
    </div>
  </header>
);
