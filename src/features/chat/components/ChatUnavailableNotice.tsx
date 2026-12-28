/**
 * Rendered by the chat entry views when no relay is configured for this
 * deployment (`NOSTR_RELAY_URLS` unset — chat ships "dark"). A plain explanation,
 * never a spinner or a crash: with no relay there is no transport to start.
 */
import { Link } from 'react-router-dom';
import { ArrowLeft, Radio } from 'lucide-react';

const ChatUnavailableNotice = () => (
  <div className="ui-page chat-page chat-unavailable mx-auto w-full max-w-2xl px-4 py-6">
    <header className="mb-4 flex items-center gap-2">
      <Link to="/" aria-label="Back" className="text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-5 w-5" />
      </Link>
      <Radio className="h-5 w-5 text-primary" aria-hidden />
      <h1 className="ui-page-title">Chat</h1>
    </header>

    <div className="ui-panel p-6 text-center">
      <img src="/manifesto/chat.webp" alt="" />
      <p className="text-sm text-muted-foreground">
        Chat is unavailable here. Explore public posts while chat is offline.
      </p>
      <Link className="chat-community-link" to="/trends/tokens/MUSIC">Visit #MUSIC ↗</Link>
    </div>
  </div>
);

export default ChatUnavailableNotice;
