import { lazy, Suspense } from 'react';
import './accounts.css';

// The chat modules stay out of the page until an account menu opens.
const ChatIdentityLine = lazy(() => import('./ChatIdentityLine'));

export const AccountChatLine = ({ address }: { address: string }) => (
  <Suspense fallback={<span className="account-chat" />}>
    <ChatIdentityLine address={address} />
  </Suspense>
);
