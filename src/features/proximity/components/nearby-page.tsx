import type { ComponentType, ReactNode } from 'react';
import { ArrowLeft, LockKeyhole, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';

import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import Spinner from '@/components/Spinner';
import { Button } from '@/components/ui/button';
import { useRoomSession } from '@/features/chat/hooks/useRoomSession';
import { useAccount } from '@/hooks';

import { isNearbyConfigured } from '../config';
import type { useFriendsNearby } from '../use-friends-nearby';

const INTRO = 'Find out when you and a friend are in the same country, city or neighborhood.';

export interface PageHeader {
  title: string;
  back: string;
  backLabel: string;
}

const Frame = ({ header, action, children }: {
  header: PageHeader;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <div className="ui-page chat-page chat-detail-page">
    <header className="mb-5 flex items-center gap-3">
      <Link
        to={header.back}
        aria-label={header.backLabel}
        className="text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-6 w-6 rtl:rotate-180" />
      </Link>
      <h1 className="ui-page-title min-w-0 flex-1 max-sm:!text-xl">{header.title}</h1>
      {action}
    </header>
    {children}
  </div>
);

/** `Content` once friends nearby can run for the account; before, what it still needs. */
export const NearbyGate = ({ header, Content }: { header: PageHeader; Content: ComponentType }) => {
  const { activeAccount } = useAccount();
  const session = useRoomSession();
  if (!isNearbyConfigured()) {
    return (
      <Frame header={header}>
        <p className="text-sm text-muted-foreground">Friends nearby isn’t available on this site.</p>
      </Frame>
    );
  }
  if (!activeAccount) {
    return (
      <Frame header={header}>
        <div className="ui-panel flex flex-col items-start gap-3 p-4">
          <p className="text-sm text-muted-foreground">
            {INTRO}
            {' '}
            Connect an account to start.
          </p>
          <ConnectWalletButton />
        </div>
      </Frame>
    );
  }
  if (!session.isUnlocked) {
    return (
      <Frame header={header}>
        <div className="ui-panel flex flex-col items-start gap-3 p-4">
          <p className="text-sm text-muted-foreground">
            {INTRO}
            {' '}
            Friends nearby pauses while chat is locked. Unlock chat to choose what each friend sees.
          </p>
          <Button disabled={!session.canUnlock || session.isUnlocking} onClick={session.unlock}>
            <LockKeyhole className="h-4 w-4" aria-hidden />
            {session.isUnlocking ? 'Unlocking…' : 'Unlock chat'}
          </Button>
          {session.error && (
            <p role="alert" className="text-sm text-error">{session.error.message}</p>
          )}
        </div>
      </Frame>
    );
  }
  // Keyed, so nothing of one account's page carries over to the next.
  return <Content key={activeAccount} />;
};

/** The frame of a page that runs: its header refreshes, and tells a save or a refresh is on. */
export const NearbyPage = ({ header, nearby, children }: {
  header: PageHeader;
  nearby: Pick<
    ReturnType<typeof useFriendsNearby>,
    'failed' | 'loaded' | 'refreshing' | 'saving' | 'refresh'
  >;
  children: ReactNode;
}) => {
  if (nearby.failed) {
    return (
      <Frame header={header}>
        <p role="alert">Couldn’t load Friends nearby. Reload the page to try again.</p>
      </Frame>
    );
  }
  if (!nearby.loaded) {
    return (
      <Frame header={header}>
        <div className="flex justify-center py-16"><Spinner className="h-16 w-16" /></div>
      </Frame>
    );
  }
  return (
    <Frame
      header={header}
      action={(
        <>
          <span role="status" className="shrink-0 text-xs text-muted-foreground max-sm:sr-only">
            {nearby.saving && 'Saving…'}
            {!nearby.saving && nearby.refreshing && 'Checking for updates…'}
          </span>
          {/* `aria-disabled`, not `disabled`: it would lose the focus while it refreshes. */}
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 rounded-full text-muted-foreground aria-disabled:opacity-50"
            aria-label="Refresh"
            title="Refresh"
            aria-disabled={nearby.refreshing}
            onClick={() => {
              if (!nearby.refreshing) void nearby.refresh();
            }}
          >
            <RefreshCw className={nearby.refreshing ? 'animate-spin' : ''} aria-hidden />
          </Button>
        </>
      )}
    >
      {children}
    </Frame>
  );
};
