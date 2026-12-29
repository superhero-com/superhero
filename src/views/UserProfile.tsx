/* eslint-disable
  import/no-named-as-default,
  import/order,
  react/function-component-definition,
  react/button-has-type,
  max-len
*/
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useNavigate, useParams, useSearchParams, Link as PoolLink,
} from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, ArrowDownLeft, ArrowUpRight, ChartPie, Rocket, Zap,
} from 'lucide-react';
import { Encoding, isAddressValid } from '@aeternity/aepp-sdk';
import AccountCreatedToken from '@/components/Account/AccountCreatedToken';
import AccountFeed from '@/components/Account/AccountFeed';
import AccountOwnedTokens from '@/components/Account/AccountOwnedTokens';
import AccountTrades from '@/components/Account/AccountTrades';
import Head from '../seo/Head';
import RightRail from '../components/layout/DeferredRightRail';
import Shell from '../components/layout/Shell';
import NotFound from './NotFound';

import { PostsService } from '../api/generated';
import {
  getLinkedBio,
  getLinkedPreferredAensName,
  getLinkedSite,
  getLinkedXUsername,
  isXLinked,
  patchAccountCacheEntry,
} from '@/api/backend';
import { AccountsService } from '../api/generated/services/AccountsService';
import { AccountTokensService } from '../api/generated/services/AccountTokensService';
import { profileHistoryQuery, profileLaunchQuery } from '@/components/Account/profileLaunchQuery';
import { TransactionsService } from '../api/generated/services/TransactionsService';
import { PostApiResponse } from '../features/social/types';
import ProfileHeaderCard from '../features/social/components/ProfileHeaderCard';
import '../features/social/views/FeedList.scss';
import '../features/social/components/FeedEdition.css';
import './UserProfile.css';
import { useAddressByChainName, useChainName } from '../hooks/useChainName';
import { usePreferredChainName } from '../hooks/usePreferredChainName';

import { useExperimentalDex } from '@/hooks/useExperimentalDex';
import AccountPortfolio from '@/components/Account/AccountPortfolio';
import ProfileTabPanel from '../features/social/components/ProfileTabPanel';
import { TabErrorState } from '../features/social/components/ProfileTabStates';
import Spinner from '../components/Spinner';
import ProfileEditModal from '../components/modals/ProfileEditModal';
import { useProfileEditDeepLink } from '../hooks/useProfileEditDeepLink';
import { usePendingXLinkChange } from '../hooks/useXLinkChanges';
import { XLinkChangePending } from '../components/XLinkChangePending';
import { useModal } from '../hooks';
import { useProfile } from '../hooks/useProfile';
import { useAeSdk } from '../hooks/useAeSdk';
import { useSocialGraphCounts } from '../hooks/useSocialGraph';
import { isMobileDevice, isStandalone } from '../utils/displayMode';
import { track } from '../lib/journey';

type TabType = 'feed' | 'owned' | 'created' | 'transactions';

type ProfileViewProps = {
  standalone: boolean;
  address: string;
  effectiveAddress: string;
};

function ProfileView({ standalone, address, effectiveAddress }: ProfileViewProps) {
  const { t } = useTranslation('common');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: graphCounts, countsStatus } = useSocialGraphCounts(effectiveAddress);
  const { chainName } = useChainName(effectiveAddress);
  const pendingChainName = usePreferredChainName(effectiveAddress);
  const { canEdit } = useProfile(effectiveAddress);
  const { activeAccount } = useAeSdk();
  const { openModal } = useModal();
  const queryClient = useQueryClient();
  const socialErrorSlotRef = useRef<HTMLDivElement>(null);

  // Send/Receive is the installed-PWA-on-mobile wallet surface: in a plain
  // browser tab, and on a desktop that merely has the app installed, the wallet
  // lives in the extension and already owns these actions. Resolved after mount
  // rather than during render because the server has no `display-mode` or user
  // agent of its own to read — deciding at render time would make the hydrated
  // tree disagree with the SSR'd one.
  const [walletActionsEnabled, setWalletActionsEnabled] = useState(false);
  useEffect(() => {
    setWalletActionsEnabled(isStandalone() && isMobileDevice());
  }, []);

  const [showExchange] = useExperimentalDex();
  const { t: portfolioCopy } = useTranslation('discovery');
  const isOwnProfile = !!activeAccount && activeAccount === effectiveAddress;
  const showWalletActions = walletActionsEnabled && !!activeAccount && !!effectiveAddress;

  const { data } = useQuery({
    queryKey: ['PostsService.listAll', effectiveAddress],
    queryFn: () => PostsService.listAll({
      limit: 100,
      page: 1,
      orderBy: 'created_at',
      orderDirection: 'DESC',
      search: '',
      accountAddress: effectiveAddress,
    }) as unknown as Promise<PostApiResponse>,
    enabled: !!effectiveAddress,
  });

  // Account info (bio, chain name, totals, embedded profile) from backend.
  // getAccount already embeds the profile (profile/public_name), so a separate
  // SuperheroApi.getProfile poll is redundant — see patchAccountCacheEntry below,
  // which keeps this cache entry in sync with profile edits directly.
  const { data: accountInfo, refetch: refetchAccount } = useQuery({
    queryKey: ['AccountsService.getAccount', effectiveAddress],
    queryFn: () => AccountsService.getAccount({
      address: effectiveAddress,
    }) as unknown as Promise<any>,
    enabled: !!effectiveAddress,
    staleTime: 10_000,
  });

  // Total of the Holdings list endpoint. The tab badge uses it so the count
  // always matches the rows the Holdings tab can actually render.
  const { data: ownedTokensPage } = useQuery({
    queryKey: ['profile-holdings-count', effectiveAddress],
    queryFn: () => AccountTokensService.listTokenHolders({
      address: effectiveAddress,
      limit: 1,
      page: 1,
    }) as unknown as Promise<{ items: any[]; meta?: { totalItems?: number } }>,
    enabled: !!effectiveAddress,
    staleTime: 60_000,
  });

  const [editOpen, setEditOpen] = useState(false);
  const [editInitialSection, setEditInitialSection] = useState<'profile' | 'x'>('profile');

  // Existing shared links use "owned" for holdings. Keep those links working
  // with the portfolio chart and the complete holdings list together.
  const tabParam = searchParams.get('tab');
  const selected = tabParam === 'portfolio' ? 'owned' : tabParam;
  const tab: TabType = selected === 'created' || selected === 'owned' || selected === 'transactions'
    ? selected : 'feed';
  const handleTabChange = (newTab: TabType) => {
    const next = new URLSearchParams(searchParams);
    if (newTab === 'feed') next.delete('tab');
    else next.set('tab', newTab === 'owned' ? 'portfolio' : newTab);
    setSearchParams(next, { replace: true, preventScrollReset: true });
  };

  const holdings = ownedTokensPage?.meta?.totalItems ?? accountInfo?.holdings_count;
  const tabs = [
    { key: 'feed', label: t('explore:posts'), icon: Zap },
    { key: 'created', label: t('account.launches'), icon: Rocket },
    { key: 'owned', label: t('account.portfolioTab'), icon: ChartPie },
    { key: 'transactions', label: t('explore:activity'), icon: Activity },
  ] as const;

  const bioText = getLinkedBio(accountInfo) || '';
  const linkedPreferredName = getLinkedPreferredAensName(accountInfo);
  // A name just linked or claimed shows right away; the account keeps
  // reporting the previous one until the API has indexed the change.
  const displayName = (
    (pendingChainName.isPending
      ? pendingChainName.name || chainName
      : linkedPreferredName || accountInfo?.public_name || chainName)
    || ''
  ).trim() || effectiveAddress;
  const isXVerified = isXLinked(accountInfo);
  const linkedXUsername = getLinkedXUsername(accountInfo);
  // Your own X link or unlink still on its way: shown instead of the "Link
  // your X account" prompt, which the not-yet-updated account would offer.
  const pendingXChange = usePendingXLinkChange(canEdit ? effectiveAddress : null);
  const linkedSite = getLinkedSite(accountInfo);
  // Posts count is the true total the list response already carries, not the
  // 100-capped page length. Undefined until loaded — the counts row renders
  // nothing rather than a zero.
  const postsTotal = data?.meta?.totalItems;

  const openProfileEdit = () => {
    setEditInitialSection('profile');
    setEditOpen(true);
  };

  useProfileEditDeepLink(canEdit, (section) => {
    setEditInitialSection(section);
    setEditOpen(true);
  });

  useEffect(() => {
    if (!effectiveAddress) return;
    // Scroll to top whenever navigating to a user profile
    window.scrollTo(0, 0);
  }, [effectiveAddress]);

  // Prefetch all tab data in the background so switching tabs is instant
  useEffect(() => {
    if (!effectiveAddress) return;

    // Prefetch feed tab data (posts and activities)
    queryClient.prefetchInfiniteQuery({
      queryKey: ['profile-posts', effectiveAddress],
      queryFn: ({ pageParam = 1 }) => PostsService.listAll({
        accountAddress: effectiveAddress,
        orderBy: 'created_at',
        orderDirection: 'DESC',
        limit: 10,
        page: pageParam,
      }) as any,
      initialPageParam: 1,
      getNextPageParam: (lastPage: any) => {
        if (
          lastPage?.meta?.currentPage
          && lastPage?.meta?.totalPages
          && lastPage.meta.currentPage < lastPage.meta.totalPages
        ) {
          return lastPage.meta.currentPage + 1;
        }
        return undefined;
      },
    });

    queryClient.prefetchInfiniteQuery(profileHistoryQuery(effectiveAddress));

    // Prefetch owned tokens tab data
    queryClient.prefetchQuery({
      queryKey: ['DataTable', { page: 1, limit: 10 }, { address: effectiveAddress, orderBy: 'balance', orderDirection: 'DESC' }],
      queryFn: () => AccountTokensService.listTokenHolders({
        address: effectiveAddress,
        orderBy: 'balance',
        orderDirection: 'DESC',
        limit: 10,
        page: 1,
      }) as unknown as Promise<{ items: any[]; meta?: any }>,
      staleTime: 60_000,
    });

    queryClient.prefetchQuery(profileLaunchQuery(effectiveAddress));

    // Prefetch transactions tab data
    queryClient.prefetchQuery({
      queryKey: ['DataTable', { page: 1, limit: 10 }, { accountAddress: effectiveAddress, includes: 'token' }],
      queryFn: () => TransactionsService.listTransactions({
        accountAddress: effectiveAddress,
        includes: 'token',
        limit: 10,
        page: 1,
      }) as unknown as Promise<{ items: any[]; meta?: any }>,
      staleTime: 30_000,
    });
  }, [effectiveAddress, queryClient]);

  const content = (
    <div className="w-full ink-profile sh-feed">
      <Head
        title={`${displayName} – Profile – Superhero`}
        description={(bioText || `View ${displayName} on Superhero, the crypto social network.`).slice(0, 160)}
        canonicalPath={`/users/${address}`}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'Person',
          name: displayName,
          identifier: effectiveAddress,
          description: bioText || undefined,
        }}
      />
      <ProfileHeaderCard
        address={effectiveAddress}
        displayName={displayName}
        handle={chainName}
        isVerified={isXVerified}
        verifiedUsername={linkedXUsername}
        bio={bioText}
        site={linkedSite}
        ownProfile={canEdit}
        followersCount={graphCounts?.followers}
        followingCount={graphCounts?.following}
        countsStatus={countsStatus}
        postsCount={postsTotal}
        onBack={() => {
          const state = (window.history?.state as any) || {};
          const canGoBack = typeof state.idx === 'number' ? state.idx > 0 : window.history.length > 1;
          if (canGoBack) navigate(-1);
          else navigate('/', { replace: true });
        }}
        onEdit={openProfileEdit}
        onEditBio={openProfileEdit}
        onTip={() => {
          track('tip_open');
          openModal({ name: 'tip', props: { toAddress: effectiveAddress } });
        }}
        onPostsClick={() => {
          handleTabChange('feed');
          document.getElementById('profile-tabs-section')?.scrollIntoView({ block: 'start' });
        }}
        errorSlotRef={socialErrorSlotRef}
      />

      {/* Wallet actions — installed PWA on mobile only. On your own profile this
          is the wallet home pair; on someone else's it is a pre-addressed Send. */}
      {showWalletActions && (
        <div className="hero-transfers">
          <button
            type="button"
            data-testid="profile-send-button"
            onClick={() => openModal({
              name: 'send',
              props: isOwnProfile ? {} : { toAddress: effectiveAddress },
            })}
            className="group flex-1 min-w-0 inline-flex h-12 items-center justify-center gap-2.5 rounded-2xl border border-solid border-[#1161FE]/40 bg-[#1161FE]/10 px-4 text-sm font-semibold text-white transition-colors hover:bg-[#1161FE]/20 hover:border-[#1161FE]/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1161FE]/60"
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#1161FE]/25">
              <ArrowUpRight className="h-4 w-4 text-[#8ab6ff]" />
            </span>
            <span className="truncate">{t('buttons.send')}</span>
          </button>
          {isOwnProfile && (
            <button
              type="button"
              data-testid="profile-receive-button"
              onClick={() => openModal({ name: 'receive', props: { address: effectiveAddress } })}
              className="group flex-1 min-w-0 inline-flex h-12 items-center justify-center gap-2.5 rounded-2xl border border-solid border-[rgba(0,255,157,0.35)] bg-[rgba(0,255,157,0.08)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[rgba(0,255,157,0.16)] hover:border-[rgba(0,255,157,0.6)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(0,255,157,0.6)]"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[rgba(0,255,157,0.2)]">
                <ArrowDownLeft className="h-4 w-4 text-[var(--neon-teal)]" />
              </span>
              <span className="truncate">{t('buttons.receive')}</span>
            </button>
          )}
        </div>
      )}

      {pendingXChange && (
        <XLinkChangePending change={pendingXChange} className="mb-4" />
      )}

      {canEdit && !pendingXChange && !isXVerified && (
        <button
          type="button"
          onClick={() => {
            setEditInitialSection('x');
            setEditOpen(true);
          }}
          className="hero-link-x"
        >
          <strong>{t('account.linkXCtaTitle')}</strong>
          <span className="text-white/70">
            {' '}
            {t('account.linkXCtaDescription')}
          </span>
        </button>
      )}

      <div id="profile-tabs-section" className="hero-tabs">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            type="button"
            key={key}
            aria-pressed={tab === key}
            aria-controls="profile-section"
            onClick={() => handleTabChange(key)}
          >
            <Icon aria-hidden size={18} strokeWidth={2.4} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div id="profile-section" className="hero-section">
        {tab === 'owned' && <AccountPortfolio key={`portfolio-${effectiveAddress}`} address={effectiveAddress} />}
        <ProfileTabPanel key={effectiveAddress} activeTab={tab}>
          {tab === 'feed' && <AccountFeed address={effectiveAddress} tab="feed" />}
          {tab === 'created' && (
            <>
              <h2 className="hero-section-title">
                {t('account.launchedHashtags')}
                {Number.isFinite(accountInfo?.total_created_tokens) && (
                  <span>{accountInfo.total_created_tokens.toLocaleString()}</span>
                )}
              </h2>
              <AccountCreatedToken address={effectiveAddress} tab="created" />
            </>
          )}
          {tab === 'owned' && (
            <>
              {isOwnProfile && showExchange && (
                <PoolLink to="/defi/portfolio" className="hero-pool-link">
                  <ChartPie size={22} aria-hidden />
                  <span>
                    <strong>{portfolioCopy('lpLink')}</strong>
                    <small>{portfolioCopy('extra')}</small>
                  </span>
                  <span aria-hidden>→</span>
                </PoolLink>
              )}
              <h2 className="hero-section-title">
                {t('explore:holdings')}
                {Number.isFinite(holdings) && <span>{holdings.toLocaleString()}</span>}
              </h2>
              <AccountOwnedTokens address={effectiveAddress} tab="owned" />
            </>
          )}
          {tab === 'transactions' && <AccountTrades address={effectiveAddress} tab="transactions" />}
        </ProfileTabPanel>
      </div>
    </div>
  );

  const handleProfileEditClose = (updatedProfile?: any) => {
    setEditOpen(false);
    setEditInitialSection('profile');
    if (updatedProfile) {
      queryClient.setQueryData(['AccountsService.getAccount', effectiveAddress], (oldData: any) => {
        const bioChanged = getLinkedBio(updatedProfile) !== getLinkedBio(oldData);
        const chainNameChanged = getLinkedPreferredAensName(updatedProfile)
          !== getLinkedPreferredAensName(oldData);
        return patchAccountCacheEntry(oldData, {
          updatedProfile,
          bioChanged,
          formBio: updatedProfile?.profile?.bio ?? '',
          chainNameChanged,
          formChainName: updatedProfile?.profile?.chain_name ?? '',
        });
      });
    }
    // Always refetch on close — X linking (and other link flows) can complete out-of-band
    // via the OAuth redirect / wallet deep link, so the cached account that drives the
    // "Link your X account" prompt may be stale even when no in-modal save happened.
    refetchAccount();
  };

  const profileModals = (
    <ProfileEditModal
      open={editOpen}
      onClose={handleProfileEditClose}
      // Hide the dialog while a save runs (or when it's dismissed mid-save) without
      // triggering the refetches in handleProfileEditClose — those would race the
      // in-flight link requests and could write pre-save data back into the cache.
      // onClose/onSaveError fire once the save settles.
      onHide={() => {
        setEditOpen(false);
        setEditInitialSection('profile');
      }}
      // A failed save may have partially applied (e.g. bio linked but site failed), so
      // refetch to restore server truth without running the dismiss logic above.
      onSaveError={() => {
        refetchAccount();
      }}
      address={effectiveAddress}
      initialBio={bioText}
      initialSection={editInitialSection}
    />
  );

  return standalone ? (
    <Shell right={<RightRail />} containerClassName="max-w-[1080px] mx-auto">
      {content}
      {profileModals}
    </Shell>
  ) : (
    <>
      {content}
      {profileModals}
    </>
  );
}

export default function UserProfile({
  standalone = true,
}: { standalone?: boolean } = {}) {
  const { t } = useTranslation('common');
  const { address = '' } = useParams();

  // Support AENS chain name route: /users/<name.chain>
  const isChainName = address.endsWith('.chain');
  const {
    address: resolvedAddress, notFound: unknownName, failed: lookupFailed, retry: retryLookup,
  } = useAddressByChainName(isChainName ? address : undefined);
  const unknownUser = isChainName
    ? unknownName
    : !isAddressValid(address, Encoding.AccountAddress);
  // Kept while the same name is looked up again, which happens once the account turns out to
  // own a newer one.
  const [found, setFound] = useState({ name: '', account: '' });
  if (resolvedAddress && (found.name !== address || found.account !== resolvedAddress)) {
    setFound({ name: address, account: resolvedAddress });
  }
  const namedAccount = resolvedAddress || (found.name === address && found.account);
  if (unknownUser) return <NotFound />;

  // The API knows accounts only by address, so nothing loads before the name is resolved.
  if (isChainName && !namedAccount) {
    const lookup = (
      <>
        <Head title={`${address} – Profile – Superhero`} canonicalPath={`/users/${address}`} />
        {lookupFailed ? (
          <TabErrorState
            onRetry={retryLookup}
            title={t('account.nameLookupFailed', { name: address })}
            subtitle={t('account.nameLookupFailedHint')}
          />
        ) : (
          <div role="status" className="flex justify-center py-16">
            <Spinner className="w-8 h-8" />
          </div>
        )}
      </>
    );
    return standalone ? (
      <Shell right={<RightRail />} containerClassName="max-w-[1080px] mx-auto">{lookup}</Shell>
    ) : lookup;
  }

  return (
    <ProfileView
      standalone={standalone}
      address={address}
      effectiveAddress={namedAccount || address}
    />
  );
}
