import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Check, Loader2, UserCheck, UserPlus, Wallet,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { relationshipKey, socialGraphScope, useSocialGraph } from '@/hooks/useSocialGraph';
import { useWalletConnect } from '@/hooks/useWalletConnect';
import { isWalletCancellation } from './shorts-like-feedback';

export const ShortsFollow = ({ address, iconOnly = false, onWalletPending }: {
  address: string; iconOnly?: boolean; onWalletPending?: (pending: boolean) => void;
}) => {
  const graph = useSocialGraph(address);
  const { connectWalletForAction } = useWalletConnect();
  const { t } = useTranslation('common');
  const client = useQueryClient();
  const [connecting, setConnecting] = useState(false);
  const [connectionFailed, setConnectionFailed] = useState(false);
  const lock = useRef(false);
  const pending = connecting || !!graph.pendingAction;
  const followingIcon = iconOnly ? UserCheck : Check;
  let Icon = graph.isFollowing ? followingIcon : UserPlus;
  let label = t(graph.isFollowing ? 'socialGraph.following' : 'socialGraph.follow');
  if (!graph.viewer) {
    Icon = iconOnly ? UserPlus : Wallet;
    label = t('socialGraph.connectToFollow');
  }
  if (pending) Icon = Loader2;
  const action = graph.isFollowing ? t('socialGraph.unfollow') : label;
  useEffect(() => {
    onWalletPending?.(pending);
    return () => onWalletPending?.(false);
  }, [pending, onWalletPending]);
  const act = async () => {
    if (lock.current) return;
    lock.current = true;
    setConnectionFailed(false);
    try {
      if (!graph.viewer) {
        setConnecting(true);
        await connectWalletForAction();
      } else if (graph.isFollowing) await graph.unfollow();
      else await graph.follow();
    } catch (error) {
      if (!isWalletCancellation(error)) setConnectionFailed(true);
    } finally { lock.current = false; setConnecting(false); }
  };
  if (graph.isSelf) return null;
  if (graph.hasBlocked || graph.blockedByThem) {
    return (
      <p className="sv-follow-note">
        {t('shorts:follow.unavailableForAccount')}
        <Link to={`/users/${address}`}>{t('shorts:follow.viewProfile')}</Link>
      </p>
    );
  }
  if (graph.configLoading || (graph.viewer && graph.relationshipLoading)) {
    if (iconOnly) {
      return <Loader2 size={18} className="animate-spin mx-2" role="status" aria-label={t('shorts:follow.loading')} />;
    }
    return <p className="sv-follow-note" role="status">{t('shorts:follow.loadingText')}</p>;
  }
  if (!graph.config?.contract_address || (graph.viewer && !graph.isReady)) {
    return (
      <div className="sv-follow-note" role="status">
        <span>{t('shorts:follow.unavailable')}</span>
        <button
          type="button"
          onClick={() => {
            client.invalidateQueries({ queryKey: ['SocialGraphService.getConfig', ...socialGraphScope()] });
            client.invalidateQueries({
              queryKey: relationshipKey(graph.viewer, address, graph.config?.contract_address),
            });
          }}
        >
          {t('shorts:common.tryAgain')}
        </button>
      </div>
    );
  }
  return (
    <div className="sv-follow-row">
      <button
        type="button"
        className={iconOnly ? 'sv-follow-icon' : `sv-follow-button ${graph.isFollowing ? 'is-following' : ''} ${!graph.viewer ? 'needs-wallet' : ''}`}
        disabled={pending}
        aria-busy={pending}
        onClick={act}
        aria-label={action}
        title={iconOnly || graph.isFollowing ? action : undefined}
      >
        <Icon size={iconOnly ? 18 : 16} aria-hidden="true" className={pending ? 'animate-spin' : undefined} />
        {!iconOnly && label}
      </button>
      {(graph.error || connectionFailed) && <p role="alert">{graph.error?.message || t('shorts:follow.connectFailed')}</p>}
    </div>
  );
};
