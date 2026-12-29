import { TokenDto } from '@/api/generated/models/TokenDto';
import TokenCandlestickChart from '@/components/charts/TokenCandlestickChart';
import { useIsMobile } from '@/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  Bank, Bubble, Feed, Swap, Vote,
} from '@/components/layout/app-header/InkIcons';
import Spinner from '@/components/Spinner';
import {
  lazy, Suspense, useEffect, useMemo, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { isTokenAddressParam, toTokenLookupParam } from '@/utils/address';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { TokenComic } from '@/features/manifesto/TokenComic';
import { CommunityCover } from '../components/community/CommunityCover';
import { CommunityFunds } from '../components/community/CommunityFunds';
import { CommunityQuote } from '../components/community/CommunityQuote';
import '../components/community/community.css';

import { TokensService } from '../../../api/generated/services/TokensService';
import { useOwnedTokens } from '../../../hooks/useOwnedTokens';
import { Head } from '../../../seo/Head';

import ShareModal from '../../../components/ui/ShareModal';

// Feature components
import {
  TokenFeedTab,
  TokenHoldersTab,
  TokenInfoTab,
  TokenTradeTab,
  TokenTransactionsTab,
} from '../components/tabs';
import { TokenVotingTab } from '../components/tabs/TokenVotingTab';
import { useDaoOpenVoteCount } from '../../dao/hooks/useDaoVotes';
import TokenOverview from '../components/TokenOverview';
import TokenPriceAlerts from '../components/TokenPriceAlerts';
import {
  PendingTransaction,
  type PendingTransactionStage,
} from '../../pending-transactions/PendingTransaction';
import { bannerShowsTransaction } from '../../pending-transactions/payload';
import { pendingTransactionTitle } from '../../pending-transactions/titles';
import { useTransactionNotification } from '../../transaction-notification';
import TokenTradeCard from '../components/TokenTradeCard';
import TokenEarnAePrompt from '../components/TokenEarnAePrompt';
import { useLiveTokenData } from '../hooks/useLiveTokenData';
import { usePendingTokenCreation, useTokenJustCreated } from '../utils/pendingTokenCreation';
import { useTokenTradeDraft } from '../hooks/useTokenTradeDraft';
import { formatTradeUnits, parseTradeUnits } from '../libs/exactTokenTradeQuote';
import { track } from '../../../lib/journey';
import { tokenTabEvent } from './tokenPageEvents';

const CommunityChat = lazy(() => import('../components/community/CommunityChat'));

const TAB_ROOM = 'chat';
const TAB_TREASURY = 'treasury';
const TAB_DETAILS = 'details';
const TAB_POSTS = 'posts';
const TAB_TRADE = 'trade';
const TAB_TRANSACTIONS = 'transactions';
const TAB_HOLDERS = 'holders';
const TAB_VOTING = 'voting';

type TabType =
  | typeof TAB_ROOM
  | typeof TAB_TREASURY
  | typeof TAB_DETAILS
  | typeof TAB_POSTS
  | typeof TAB_TRADE
  | typeof TAB_TRANSACTIONS
  | typeof TAB_HOLDERS
  | typeof TAB_VOTING;

const CommunityPage = () => {
  const { t: trend } = useTranslation('trending');
  const { t: tCommon } = useTranslation('common');
  const { tokenName } = useParams<{ tokenName: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  // State
  const requestedTab = new URLSearchParams(location.search).get('tab');
  const linkedTab = requestedTab === TAB_HOLDERS || requestedTab === TAB_ROOM ? requestedTab : null;
  const [activeTab, setActiveTab] = useState<TabType>(linkedTab ?? TAB_POSTS);
  useEffect(() => {
    if (linkedTab) setActiveTab(linkedTab);
  }, [linkedTab]);
  const [showShareModal, setShowShareModal] = useState(false);
  const [tradeActionSheet, setTradeActionSheet] = useState(false);

  const [creationDismissed, setCreationDismissed] = useState(false);
  const isMobile = useIsMobile(1024);
  const showTrade = new URLSearchParams(location.search).get('showTrade');
  const showTradePanels = !/^(0|false|off)$/i.test(showTrade ?? '');
  // We only need to know whether the user holds *this* token, so narrow the
  // account-tokens query by the trend name server-side instead of pulling the
  // whole portfolio. The address match in `ownsThisToken` keeps it precise even
  // if `search` matches fuzzily.
  const { ownedTokens } = useOwnedTokens({ search: tokenName });
  const [holdersOnly, setHoldersOnly] = useState(false);
  const [composer, setComposer] = useState<'post' | 'proposal' | null>(null);
  const showComposer = composer !== null;
  const tradePrefillAppliedRef = useRef(false);
  const panels = useRef<HTMLDivElement>(null);

  // A tab the visitor picked (not one switched to by the page itself).
  const openTab = (tab: TabType) => {
    const name = tokenTabEvent(tab);
    if (name && tab !== activeTab) track(name);
    if (linkedTab && tab !== linkedTab) {
      const params = new URLSearchParams(location.search);
      params.delete('tab');
      navigate({ search: params.toString() }, { replace: true, preventScrollReset: true });
    }
    setActiveTab(tab);
    const content = panels.current;
    if (content && content.getBoundingClientRect().top < (isMobile ? 128 : 60)) {
      content.scrollIntoView?.({ block: 'start' });
    }
  };

  const closeTradeActionSheet = () => {
    setTradeActionSheet(false);
    const params = new URLSearchParams(location.search);
    if (params.has('openTrade')) {
      params.delete('openTrade');
      navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
    }
  };

  // Ensure token page starts at top on mount
  useEffect(() => {
    try { window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }); } catch { window.scrollTo(0, 0); }
  }, []);

  useEffect(() => {
    if (!showTradePanels) {
      setTradeActionSheet(false);
    }
  }, [showTradePanels]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const openTrade = params.get('openTrade');
    if (openTrade === '1' && showTradePanels) {
      if (isMobile) {
        setTradeActionSheet(true);
      } else {
        setActiveTab(TAB_TRADE);
      }
    }
  }, [location.search, showTradePanels, isMobile]);

  // Post-deploy flow: CreateTokenView navigates here with ?created=true.
  const createdParam = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get('created') === 'true';
  }, [location.search]);

  // A creation of this token still on its way, from this visit or an earlier
  // one: coming back to the page, or reloading it, keeps showing the wait
  // instead of "token not found".
  const pendingCreation = usePendingTokenCreation(tokenName);
  // Live in the backend already, but this page may not have refetched it yet.
  const justCreated = useTokenJustCreated(tokenName);
  const isTokenNewlyCreated = createdParam || Boolean(pendingCreation) || justCreated;
  // Shown in one place at a time: the top banner when it has it, this page
  // when it does not (dismissed, or taken by another transaction).
  const { notificationState } = useTransactionNotification();
  const bannerShowsCreation = Boolean(
    pendingCreation && bannerShowsTransaction(notificationState, pendingCreation),
  );

  // Token data query
  const {
    isError,
    isLoading,
    data: _token,
    refetch,
  } = useQuery<TokenDto | null>({
    queryKey: ['TokensService.findByAddress', tokenName],
    queryFn: async () => {
      if (!tokenName) throw new Error('Token name is required');
      try {
        const result = await TokensService.findByAddress({
          address: toTokenLookupParam(tokenName),
        });
        if (!result) {
          throw new Error('Token not found');
        }
        return result;
      } catch (err) {
        console.error('Error fetching token:', err);
        throw new Error('Token not found');
      }
    },
    retry: (failureCount) => (isTokenNewlyCreated ? true : failureCount <= 3),
    retryDelay: 10000,
    staleTime: 60000,
    enabled: !!tokenName,
  });

  const { tokenData } = useLiveTokenData({ token: _token, lookup: tokenName });
  const token = useMemo(() => ({ ...tokenData }), [tokenData]);

  // Where the creation is. The pending-transactions store watches the chain
  // and the backend for it (and refetches this token everywhere once live).
  let creationStage: PendingTransactionStage = 'sent';
  if (token?.sale_address || justCreated) creationStage = 'live';
  else if (pendingCreation?.step === 'confirmed') creationStage = 'confirmed';

  // Poll every 5 seconds until the token is available. While the store still
  // has it waiting on the chain there is nothing to find yet; without an entry
  // (a link opened elsewhere) keep asking regardless.
  const waitingOnChain = pendingCreation?.step === 'sent';
  useEffect(() => {
    if (!isTokenNewlyCreated || token?.sale_address || waitingOnChain) return () => { };

    const intervalId = setInterval(() => {
      refetch();
    }, 5000);

    return () => clearInterval(intervalId);
  }, [isTokenNewlyCreated, token?.sale_address, refetch, waitingOnChain]);

  // Once the token is live, drop the post-deploy query params.
  useEffect(() => {
    if (!createdParam || !token?.sale_address || isLoading) return;
    const params = new URLSearchParams(location.search);
    params.delete('created');
    params.delete('txHash');
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true },
    );
  }, [createdParam, token?.sale_address, isLoading, location.pathname, location.search, navigate]);

  const openTradePanel = () => {
    const params = new URLSearchParams(location.search);
    params.set('showTrade', '1');
    params.set('openTrade', '1');
    navigate({ pathname: location.pathname, search: params.toString() });
  };
  const ensureTradePanelsVisible = () => {
    const params = new URLSearchParams(location.search);
    params.set('showTrade', '1');
    if (params.has('openTrade')) params.delete('openTrade');
    navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
  };

  const { switchTradeView, prefillBuy } = useTokenTradeDraft(token.sale_address, token.address);
  const openTradeFor = (buy: boolean) => {
    if (buy) track('token_buy_open');
    switchTradeView(buy);
    if (isMobile) openTradePanel();
    else openTab(TAB_TRADE);
  };

  // Posts are found by the token's name, which a link by address does not tell.
  const feedName = token.name || (isTokenAddressParam(tokenName || '') ? '' : tokenName);

  // Derived states
  const isTokenPending = isTokenNewlyCreated && !token?.sale_address;

  useEffect(() => {
    if (tradePrefillAppliedRef.current || !token.sale_address || !showTradePanels) return;
    const params = new URLSearchParams(location.search);
    const tradeType = params.get('trade');
    const amountRaw = params.get('amount')?.trim();
    if (tradeType !== 'buy' || !amountRaw) return;
    const decimals = Number(token.decimals ?? 18);
    const units = parseTradeUnits(amountRaw, decimals);
    if (!units) return;
    prefillBuy(/e/i.test(amountRaw) ? formatTradeUnits(units, decimals) : amountRaw);
    tradePrefillAppliedRef.current = true;
    if (isMobile) {
      setTradeActionSheet(true);
    } else {
      setActiveTab(TAB_TRADE);
    }
  }, [location.search, isMobile, prefillBuy, showTradePanels, token.sale_address, token.decimals]);

  // Share URL
  const shareUrl = new URL(location.pathname, window.location.origin).href;

  // Check if user owns this token
  const ownsThisToken = useMemo(() => {
    if (!token || !ownedTokens?.length) return false;

    // `useOwnedTokens` returns the nested `row.token` objects from
    // `/api/accounts/{address}/tokens`, so we can match directly by address.
    const tokenAddressValue = String((token as any)?.address || '').toLowerCase();
    const tokenSaleAddress = String((token as any)?.sale_address || '').toLowerCase();
    const target = tokenSaleAddress || tokenAddressValue;
    if (!target) return false;

    return ownedTokens.some((owned: any) => {
      const addr = String(owned?.address || '').toLowerCase();
      const sale = String(owned?.sale_address || '').toLowerCase();
      return addr === target || sale === target;
    });
  }, [token, ownedTokens]);

  // Check if token doesn't exist (but don't block the UI)
  const tokenDoesNotExist = (isError || _token === null)
    && !token.sale_address && !isTokenNewlyCreated && !isLoading;

  // Open DAO votes, for the count on the Voting tab.
  const openVoteCount = useDaoOpenVoteCount(tokenDoesNotExist ? undefined : token?.sale_address);

  // Switch to an available tab if token doesn't exist and current tab requires token
  useEffect(() => {
    if (tokenDoesNotExist && activeTab !== TAB_POSTS) setActiveTab(TAB_POSTS);
  }, [tokenDoesNotExist, activeTab]);

  const tag = token.symbol || token.name || tokenName || '';
  const writePost = (intent: 'post' | 'proposal') => {
    openTab(TAB_POSTS);
    setHoldersOnly(false);
    setComposer((draft) => draft ?? intent);
  };
  const share = () => {
    track('token_share_click');
    setShowShareModal(true);
  };
  const tabs = [
    { id: TAB_POSTS, label: trend('tokenSale.tabPosts'), Icon: Feed },
    { id: TAB_ROOM, label: tCommon('community.chat'), Icon: Bubble },
    { id: TAB_TREASURY, label: tCommon('community.treasury'), Icon: Bank },
    { id: TAB_VOTING, label: trend('tokenSale.tabVoting'), Icon: Vote },
    { id: TAB_TRADE, label: trend('tokenSale.tabTrade'), Icon: Swap },
  ] as const;
  const marketTabs = [
    { id: TAB_TRADE, label: trend('chart.title') },
    { id: TAB_TRANSACTIONS, label: trend('tokenSale.tabTransactions') },
    { id: TAB_DETAILS, label: tCommon('community.info') },
  ] as const;
  const marketView = marketTabs.some(({ id }) => activeTab === id);
  const showFund = !marketView && activeTab !== TAB_TREASURY
    && (!isMobile || activeTab !== TAB_POSTS);
  const selectTab = (tab: TabType) => {
    if (tab === TAB_TRADE && !showTradePanels) ensureTradePanelsVisible();
    openTab(tab);
  };

  return (
    <div className="ink-token community max-w-[min(1400px,100%)] mx-auto min-h-screen text-white px-4">
      <Head
        title={tokenDoesNotExist
          ? `Create #${tokenName} Token on Superhero.com`
          : `#${tag} ${tCommon('community.title')} – Superhero`}
        description={tokenDoesNotExist
          ? `Token #${tokenName} doesn't exist yet. Be the first to create it and start building a community!`
          : String(token.metaInfo?.description || tCommon('community.description', { tag })).slice(0, 160)}
        canonicalPath={`/trends/tokens/${tokenName}`}
        jsonLd={tokenDoesNotExist ? undefined : {
          '@context': 'https://schema.org',
          '@type': 'CryptoCurrency',
          name: token?.name || token?.symbol || tokenName,
          symbol: token?.symbol,
          identifier: token?.address || token?.sale_address,
        }}
      />
      <CommunityCover
        tag={tag}
        token={token}
        owned={ownsThisToken}
        locked={tokenDoesNotExist}
        onShare={share}
        onHolders={() => selectTab(TAB_HOLDERS)}
        onTreasury={isMobile ? () => selectTab(TAB_TREASURY) : undefined}
      />

      {isTokenPending && <p role="status" className="community-notice">{trend('overview.pending')}</p>}
      {tokenDoesNotExist && (
        <section className="community-notice">
          <h2>{trend('tokenSale.tokenNotCreatedYet')}</h2>
          <p>{trend('overview.missing')}</p>
          <button
            type="button"
            className="community-action"
            onClick={() => navigate(`/trends/create?tokenName=${encodeURIComponent((tokenName || '').slice(0, 20))}`)}
          >
            {trend('tokenSale.createThisToken')}
          </button>
        </section>
      )}
      <nav className="community-tabs" aria-label={tCommon('community.nav', { tag })}>
        {tabs.map(({ id, label, Icon }) => {
          const disabled = tokenDoesNotExist && id !== TAB_POSTS;
          const active = id === activeTab || (marketView && id === TAB_TRADE);
          return (
            <button
              type="button"
              key={id}
              disabled={disabled}
              aria-pressed={active}
              title={disabled ? trend('tokenSale.createTokenToUnlock') : undefined}
              onClick={() => selectTab(id)}
            >
              <Icon size={19} aria-hidden="true" />
              {label}
              {id === TAB_VOTING && openVoteCount > 0 && (
                <span aria-label={trend('tokenSale.openVotes', { count: openVoteCount })}>{openVoteCount}</span>
              )}
            </button>
          );
        })}
      </nav>
      {marketView && <TokenComic compact />}
      <div className="community-grid" ref={panels}>
        <div className="community-main">
          {marketView && (
            <div className="community-filters">
              {marketTabs.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={activeTab === id} onClick={() => selectTab(id)}>{label}</button>
              ))}
            </div>
          )}
          {feedName && (activeTab === TAB_POSTS || showComposer) && (
            <div hidden={activeTab !== TAB_POSTS}>
              <TokenFeedTab
                token={{ ...token, name: feedName, symbol: feedName } as TokenDto}
                showComposer={showComposer}
                proposal={composer === 'proposal'}
                setShowComposer={(open) => setComposer(open ? 'post' : null)}
                holdersOnly={holdersOnly}
                setHoldersOnly={setHoldersOnly}
              />
            </div>
          )}
          {activeTab !== TAB_POSTS && isLoading && !token.sale_address && !isTokenPending && (
            <p role="status" className="community-notice">{trend('overview.loading')}</p>
          )}
          {token.sale_address && (
            <>
              {activeTab === TAB_ROOM && (
                <Suspense fallback={<Spinner />}>
                  <CommunityChat
                    saleAddress={token.sale_address}
                    tag={tag}
                    onPost={() => writePost('post')}
                  />
                </Suspense>
              )}
              {activeTab === TAB_TREASURY && (
                <CommunityFunds token={token} onVotes={() => selectTab(TAB_VOTING)} />
              )}
              {activeTab === TAB_VOTING && (
                <TokenVotingTab token={token} onDiscuss={() => writePost('proposal')} />
              )}
              {activeTab === TAB_HOLDERS && (
                <>
                  <h2 className="community-section">{trend('tokenSale.tabHolders')}</h2>
                  <TokenHoldersTab token={token} />
                </>
              )}
              {activeTab === TAB_TRANSACTIONS && <TokenTransactionsTab token={token} />}
              {activeTab === TAB_DETAILS && (
                <>
                  <TokenOverview
                    token={token}
                    tokenName={tag}
                    owned={ownsThisToken}
                    onShare={share}
                    compact
                  />
                  <TokenInfoTab token={token} />
                </>
              )}
              {activeTab === TAB_TRADE && showTradePanels && (
                <>
                  {isMobile ? (
                    <TokenTradeTab
                      token={token}
                      onBuy={() => openTradeFor(true)}
                      onSell={() => openTradeFor(false)}
                    />
                  ) : (
                    <TokenCandlestickChart token={token} className="w-full" />
                  )}
                  <TokenPriceAlerts
                    saleAddress={token.sale_address}
                    symbol={tag}
                    priceAe={token.price_data?.ae}
                  />
                </>
              )}
            </>
          )}
        </div>
        {token.sale_address && (
          <aside className="community-aside" data-market={marketView}>
            {showTradePanels && !isMobile && (marketView
              ? <TokenTradeCard token={token} />
              : (
                <CommunityQuote
                  token={token}
                  onChart={() => selectTab(TAB_TRADE)}
                  onOrder={openTradeFor}
                  onHistory={() => selectTab(TAB_TRANSACTIONS)}
                  onInfo={() => selectTab(TAB_DETAILS)}
                />
              ))}
            {showFund && (
              <CommunityFunds token={token} onTreasury={() => selectTab(TAB_TREASURY)} />
            )}
            {marketView && <TokenEarnAePrompt />}
          </aside>
        )}
      </div>
      {!marketView && <TokenComic compact />}

      {/* Mobile Trading Modal */}
      {(isMobile && showTradePanels && tradeActionSheet && token?.sale_address) && (
        <div
          className="fixed inset-0 z-[1050] bg-black/50 flex items-end"
          onClick={closeTradeActionSheet}
          role="presentation"
          style={{
            paddingBottom: 'var(--mobile-footer-actual-height, calc(var(--mobile-footer-height) + env(safe-area-inset-bottom) + 12px))',
          }}
        >
          <div
            className="w-full max-h-[85vh] overflow-y-auto supports-not-[backdrop-filter]:bg-black/70 [backdrop-filter:blur(8px)] [-webkit-backdrop-filter:blur(8px)]"
            onClick={(event) => event.stopPropagation()}
            role="presentation"
          >
            <TokenTradeCard
              token={token}
              onClose={closeTradeActionSheet}
            />
          </div>
        </div>
      )}

      {/* Share Modal */}
      <ShareModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        shareUrl={shareUrl}
        title={trend('overview.shareToken', { name: `#${tag}` })}
      />

      {/* Token creation on its way */}
      {/* Once live, the top banner says so; nothing left to wait for here. */}
      {isTokenPending && !creationDismissed && !bannerShowsCreation && !justCreated && (
        <PendingTransaction
          variant="floating"
          title={pendingTransactionTitle(tCommon, {
            kind: 'create_token',
            meta: { tokenName: pendingCreation?.meta.tokenName ?? tokenName ?? '' },
          })}
          stage={creationStage}
          startedAt={pendingCreation?.startedAt}
          onDismiss={() => setCreationDismissed(true)}
        />
      )}
    </div>
  );
};

// Scope the composer, room, filters and order sheet to the current route.
const TokenSaleDetails = () => {
  const { tokenName } = useParams();
  return <CommunityPage key={tokenName} />;
};

export default TokenSaleDetails;
