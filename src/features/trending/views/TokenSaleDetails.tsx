import { TokenDto } from '@/api/generated/models/TokenDto';
import TokenCandlestickChart from '@/components/charts/TokenCandlestickChart';
import { useIsMobile } from '@/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Flame,
  Info,
  Lock,
  Plus,
  TrendingUp,
  Users,
  Vote,
} from 'lucide-react';
import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toTokenLookupParam } from '@/utils/address';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { cn } from '@/lib/utils';

import { TokensService } from '../../../api/generated/services/TokensService';
import { useOwnedTokens } from '../../../hooks/useOwnedTokens';
import { Head } from '../../../seo/Head';

import LatestTransactionsCarousel from '../../../components/Trendminer/LatestTransactionsCarousel';
import TokenChat from '../../../components/Trendminer/TokenChat';
import TokenCommunityChatButton from '../../chat/components/TokenCommunityChatButton';
import { Button } from '../../../components/ui/button';
import {
  Card,
} from '../../../components/ui/card';
import ShareModal from '../../../components/ui/ShareModal';

// Feature components
import { TokenSummary } from '../../bcl/components';
import TokenCandlestickChartSkeleton from '../components/Skeletons/TokenCandlestickChartSkeleton';
import TokenSaleSidebarSkeleton from '../components/Skeletons/TokenSaleSidebarSkeleton';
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
import TokenExploreLink from '../components/TokenExploreLink';
import {
  PendingTransaction,
  type PendingTransactionStage,
} from '../../pending-transactions/PendingTransaction';
import { bannerShowsTransaction } from '../../pending-transactions/payload';
import { pendingTransactionTitle } from '../../pending-transactions/titles';
import { useTransactionNotification } from '../../transaction-notification';
import TokenRanking from '../components/TokenRanking/TokenRanking';
import TokenTradeCard from '../components/TokenTradeCard';
import TokenEarnAePrompt from '../components/TokenEarnAePrompt';
import { useLiveTokenData } from '../hooks/useLiveTokenData';
import { usePendingTokenCreation, useTokenJustCreated } from '../utils/pendingTokenCreation';
import { useTokenTradeDraft } from '../hooks/useTokenTradeDraft';
import { formatTradeUnits, parseTradeUnits } from '../libs/exactTokenTradeQuote';
import { track } from '../../../lib/journey';
import { tokenTabEvent } from './tokenPageEvents';

// Tab constants
const TAB_DETAILS = 'details';
const TAB_CHAT = 'posts';
const TAB_TRADE = 'trade';
const TAB_TRANSACTIONS = 'transactions';
const TAB_HOLDERS = 'holders';
const TAB_VOTING = 'voting';

type TabType =
  | typeof TAB_DETAILS
  | typeof TAB_CHAT
  | typeof TAB_TRADE
  | typeof TAB_TRANSACTIONS
  | typeof TAB_HOLDERS
  | typeof TAB_VOTING;

// .
function tabBorderClass(disabled: boolean, active: boolean): string {
  if (disabled) return 'border-b-2 border-transparent cursor-not-allowed opacity-50';
  return active ? 'border-b-2 border-[#4ecdc4]' : 'border-b-2 border-transparent';
}

function tabLabelClass(disabled: boolean, active: boolean): string {
  if (disabled) return 'text-white/30';
  return active ? 'font-semibold text-white' : 'text-white/60';
}

function mobileTabBtnClass(tokenDoesNotExist: boolean, isActive: boolean): string {
  if (tokenDoesNotExist) return 'text-white/30 cursor-not-allowed opacity-50';
  return isActive ? 'text-white border-b-2 border-[#4ecdc4]' : 'text-white/60 hover:text-white';
}

const TokenSaleDetails = () => {
  const { t } = useTranslation();
  const { t: tCommon } = useTranslation('common');
  const { tokenName } = useParams<{ tokenName: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  // State
  const [activeTab, setActiveTab] = useState<TabType>(TAB_CHAT);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showDeployedMessage, setShowDeployedMessage] = useState(false);
  const [tradeActionSheet, setTradeActionSheet] = useState(false);

  const [creationDismissed, setCreationDismissed] = useState(false);
  const isMobile = useIsMobile();
  const [showTradePanels, setShowTradePanels] = useState(() => {
    const params = new URLSearchParams(location.search);
    const showTradeParam = params.get('showTrade');
    if (showTradeParam === null) return true;
    const normalized = showTradeParam.toLowerCase();
    return !(normalized === '0' || normalized === 'false' || normalized === 'off');
  });
  // We only need to know whether the user holds *this* token, so narrow the
  // account-tokens query by the trend name server-side instead of pulling the
  // whole portfolio. The address match in `ownsThisToken` keeps it precise even
  // if `search` matches fuzzily.
  const { ownedTokens } = useOwnedTokens({ search: tokenName });
  const [holdersOnly, setHoldersOnly] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  const tradePrefillAppliedRef = useRef(false);
  const tabAutoScrollInitRef = useRef(false);

  // A tab the visitor picked (not one switched to by the page itself).
  const openTab = (tab: TabType) => {
    const name = tokenTabEvent(tab);
    if (name && tab !== activeTab) track(name);
    setActiveTab(tab);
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

  // On tab change, auto-scroll to top (skip initial render)
  useEffect(() => {
    if (!tabAutoScrollInitRef.current) {
      tabAutoScrollInitRef.current = true;
      return;
    }
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { window.scrollTo(0, 0); }
  }, [activeTab]);

  useEffect(() => {
    tradePrefillAppliedRef.current = false;
  }, [tokenName]);

  useEffect(() => {
    setShowComposer(!isMobile);
  }, [tokenName, isMobile]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const showTradeParam = params.get('showTrade');
    if (showTradeParam === null) {
      setShowTradePanels(true);
      return;
    }
    const normalized = showTradeParam.toLowerCase();
    setShowTradePanels(!(normalized === '0' || normalized === 'false' || normalized === 'off'));
  }, [location.search, tokenName]);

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
    const showTradeParam = params.get('showTrade');
    const normalized = (showTradeParam || '').toLowerCase();
    if (showTradeParam && (normalized === '0' || normalized === 'false' || normalized === 'off')) {
      params.set('showTrade', '1');
    }
    if (params.has('openTrade')) params.delete('openTrade');
    navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
    setShowTradePanels(true);
  };

  const { switchTradeView, prefillBuy } = useTokenTradeDraft(token.sale_address, token.address);
  const openTradeFor = (buy: boolean) => {
    if (buy) track('token_buy_open');
    switchTradeView(buy);
    openTradePanel();
  };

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
    }
  }, [location.search, isMobile, prefillBuy, showTradePanels, token.sale_address, token.decimals]);

  // Share URL
  const shareUrl = useMemo(() => window.location.href, []);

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
  const tokenDoesNotExist = isError && !isTokenNewlyCreated && !isLoading;

  // Open DAO votes, for the count on the Voting tab.
  const openVoteCount = useDaoOpenVoteCount(tokenDoesNotExist ? undefined : token?.sale_address);

  // Switch to an available tab if token doesn't exist and current tab requires token
  useEffect(() => {
    if (tokenDoesNotExist) {
      const lockedTabs = [TAB_TRADE, TAB_TRANSACTIONS, TAB_HOLDERS, TAB_VOTING];
      if (lockedTabs.includes(activeTab)) {
        setActiveTab(TAB_CHAT);
      }
    }
  }, [tokenDoesNotExist, activeTab]);

  return (
    <div className="max-w-[min(1536px,100%)] mx-auto min-h-screen  text-white px-4">
      <Head
        title={tokenDoesNotExist
          ? `Create #${tokenName} Token on Superhero.com`
          : `Buy #${token?.symbol || token?.name || tokenName} on Superhero.com`}
        description={tokenDoesNotExist
          ? `Token #${tokenName} doesn't exist yet. Be the first to create it and start building a community!`
          : (token?.metaInfo?.description || `Explore ${token?.symbol || token?.name || tokenName} token, trades, holders and posts.`).slice(0, 160)}
        canonicalPath={`/trends/tokens/${tokenName}`}
        jsonLd={tokenDoesNotExist ? undefined : {
          '@context': 'https://schema.org',
          '@type': 'CryptoCurrency',
          name: token?.name || token?.symbol || tokenName,
          symbol: token?.symbol,
          identifier: token?.address || token?.sale_address,
        }}
      />
      {!isMobile && showTradePanels ? (
        <LatestTransactionsCarousel headerStart={<TokenExploreLink />} />
      ) : (
        <div className="mb-2"><TokenExploreLink /></div>
      )}

      {isMobile && (
        <div className="sticky top-[calc(var(--mobile-navigation-height)+env(safe-area-inset-top))] z-[1000] -mx-4 mb-3 border-b border-white/10 bg-[#0a0a0f]/70 backdrop-blur-xl shadow-[0_10px_30px_rgba(0,0,0,0.35)]">
          <div className="pt-2 pb-2">
            <div className="overflow-x-auto px-3">
              <div className="flex items-center gap-4 min-w-max">
                {[
                  {
                    id: TAB_CHAT, label: t('trending.tokenSale.tabFeed'), Icon: Flame, requiresToken: false,
                  },
                  {
                    id: TAB_TRADE, label: t('trending.tokenSale.tabTrade'), Icon: BarChart3, requiresToken: true,
                  },
                  {
                    id: TAB_DETAILS, label: t('trending.tokenSale.tabInfo'), Icon: Info, requiresToken: false,
                  },
                  {
                    id: TAB_TRANSACTIONS, label: t('trending.tokenSale.tabTransactions'), Icon: TrendingUp, requiresToken: true,
                  },
                  {
                    id: TAB_HOLDERS, label: t('trending.tokenSale.tabHolders'), Icon: Users, requiresToken: true,
                  },
                  {
                    id: TAB_VOTING, label: t('trending.tokenSale.tabVoting'), Icon: Vote, requiresToken: true,
                  },
                ].map((tab) => {
                  const isActive = activeTab === tab.id;
                  const isDisabled = tokenDoesNotExist && tab.requiresToken;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => {
                        if (isDisabled) return;
                        if (tab.id === TAB_TRADE) {
                          ensureTradePanelsVisible();
                        }
                        openTab(tab.id as TabType);
                      }}
                      className={`pb-1 transition-colors ${tabBorderClass(isDisabled, isActive)}`}
                      title={isDisabled ? t('trending.tokenSale.createTokenToUnlock') : undefined}
                    >
                      <span className="flex items-center gap-1">
                        {isDisabled ? (
                          <Lock className="h-3.5 w-3.5 text-white/30" />
                        ) : (
                          <tab.Icon className={`h-3.5 w-3.5 ${isActive ? 'text-white' : 'text-white/60'}`} />
                        )}
                        <span className={`text-xs ${tabLabelClass(isDisabled, isActive)}`}>
                          {tab.label}
                        </span>
                        {tab.id === TAB_VOTING && !isDisabled && openVoteCount > 0 && (
                          <>
                            <span className="dao-v-count" aria-hidden="true">{openVoteCount}</span>
                            <span className="sr-only">{`, ${t('trending.tokenSale.openVotes', { count: openVoteCount })}`}</span>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Deploy Success Message */}
      {showDeployedMessage && (
        <div className="bg-green-500/10 border border-green-500/30 rounded-2xl p-4 mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-green-500 flex items-center justify-center">
              ✓
            </div>
            <div>
              <h3 className="font-semibold text-green-400">
                {t('trending.tokenSale.tokenDeployedSuccessfully')}
              </h3>
              <p className="text-green-300/70 text-sm">
                {t('trending.tokenSale.tokenNowLive')}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowDeployedMessage(false)}
            className="text-green-400 hover:text-green-300"
          >
            ×
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Main Content (Left Column on Desktop, Full Width on Mobile) */}
        <div
          className={cn(isMobile ? 'col-span-1 mb-8' : 'lg:col-span-2 lg:col-start-1', 'flex flex-col gap-4')}
        >
          <TokenOverview
            token={token}
            tokenName={tokenName}
            owned={ownsThisToken}
            loading={isLoading}
            pending={isTokenPending}
            error={isError}
            onShare={() => {
              track('token_share_click');
              setShowShareModal(true);
            }}
          />

          {!isTokenPending && !tokenDoesNotExist && token?.sale_address && (
            <TokenPriceAlerts
              key={token.sale_address}
              saleAddress={token.sale_address}
              symbol={token.symbol || token.name}
              priceAe={token.price_data?.ae}
            />
          )}

          {/* Chart */}
          {showTradePanels && !isMobile && !tokenDoesNotExist && (
            (isLoading && !token?.sale_address) ? (
              <TokenCandlestickChartSkeleton boilerplate={isTokenPending} />
            ) : (
              <TokenCandlestickChart token={token} className="w-full" />
            )
          )}
          {/* Tabs Section */}
          {/* Tab Headers */}
          {!isMobile && (
            <div className="flex border-b border-white/10">
              <button
                type="button"
                onClick={() => openTab(TAB_CHAT)}
                className={cn(
                  'flex-1 px-4 py-3 text-[10px] font-bold transition-colors',
                  activeTab === TAB_CHAT ? 'text-white border-b-2 border-[#4ecdc4]' : 'text-white/60 hover:text-white',
                )}
              >
                <span className="flex items-center justify-center gap-1.5">
                  {t('trending.tokenSale.tabPosts')}
                </span>
              </button>
              <button
                type="button"
                disabled={tokenDoesNotExist}
                onClick={() => !tokenDoesNotExist && openTab(TAB_TRANSACTIONS)}
                className={`flex-1 px-4 py-3 text-[10px] font-bold transition-colors ${mobileTabBtnClass(tokenDoesNotExist, activeTab === TAB_TRANSACTIONS)}`}
                title={tokenDoesNotExist ? t('trending.tokenSale.createTokenToUnlock') : undefined}
              >
                <span className="flex items-center justify-center gap-1.5">
                  {tokenDoesNotExist && <Lock className="h-3 w-3" />}
                  <span>{t('trending.tokenSale.tabTransactions')}</span>
                </span>
              </button>
              <button
                type="button"
                disabled={tokenDoesNotExist}
                onClick={() => !tokenDoesNotExist && openTab(TAB_HOLDERS)}
                className={`flex-1 px-4 py-3 text-[10px] font-bold transition-colors ${mobileTabBtnClass(tokenDoesNotExist, activeTab === TAB_HOLDERS)}`}
                title={tokenDoesNotExist ? t('trending.tokenSale.createTokenToUnlock') : undefined}
              >
                <span className="flex items-center justify-center gap-1.5">
                  {tokenDoesNotExist && <Lock className="h-3 w-3" />}
                  <span>
                    {t('trending.tokenSale.tabHolders')}
                    {!tokenDoesNotExist && ` (${token?.holders_count || 0})`}
                  </span>
                </span>
              </button>
              <button
                type="button"
                disabled={tokenDoesNotExist}
                onClick={() => !tokenDoesNotExist && setActiveTab(TAB_VOTING)}
                className={`flex-1 px-4 py-3 text-[10px] font-bold transition-colors ${mobileTabBtnClass(tokenDoesNotExist, activeTab === TAB_VOTING)}`}
                title={tokenDoesNotExist ? t('trending.tokenSale.createTokenToUnlock') : undefined}
              >
                <span className="flex items-center justify-center gap-1.5">
                  {tokenDoesNotExist && <Lock className="h-3 w-3" />}
                  <span>{t('trending.tokenSale.tabVoting')}</span>
                  {!tokenDoesNotExist && openVoteCount > 0 && (
                    <>
                      <span className="dao-v-count" aria-hidden="true">{openVoteCount}</span>
                      <span className="sr-only">{`, ${t('trending.tokenSale.openVotes', { count: openVoteCount })}`}</span>
                    </>
                  )}
                </span>
              </button>
            </div>
          )}

          {/* Tab Content */}
          <div className={`p-0 md:p-1 ${isMobile ? 'mb-24 pb-4' : ''}`}>
            {isMobile && activeTab === TAB_CHAT && !tokenDoesNotExist && token?.sale_address && (
              <TokenEarnAePrompt className="mb-3" />
            )}
            {isMobile && activeTab === TAB_DETAILS && (
              tokenDoesNotExist ? (
                <Card className="bg-white/[0.02] border-white/10 p-6">
                  <div className="text-center">
                    <div
                      className="w-20 h-20 mx-auto mb-4 rounded-2xl flex items-center justify-center"
                      style={{
                        background: 'linear-gradient(135deg, rgba(255, 107, 107, 0.15) 0%, rgba(78, 205, 196, 0.15) 100%)',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                      }}
                    >
                      <svg
                        className="w-10 h-10 text-white/40"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M12 4v16m8-8H4"
                        />
                      </svg>
                    </div>
                    <h3 className="text-lg font-bold text-white mb-2">
                      {t('trending.tokenSale.tokenNotCreatedYet')}
                    </h3>
                    <p className="text-white/60 text-sm mb-4">
                      {t('trending.tokenSale.tokenNotCreatedYetHint')}
                    </p>
                    <Button
                      size="lg"
                      onClick={() => {
                        const truncatedName = (tokenName || '').slice(0, 20);
                        navigate(`/trends/create?tokenName=${encodeURIComponent(truncatedName)}`);
                      }}
                      className="w-full px-6 py-5 text-sm font-bold rounded-xl transition-all duration-300 hover:scale-105"
                      style={{
                        background: 'linear-gradient(135deg, var(--neon-teal) 0%, var(--neon-blue) 100%)',
                        color: '#0a0a0f',
                        border: 'none',
                      }}
                    >
                      {t('trending.tokenSale.createThisToken')}
                    </Button>
                  </div>
                </Card>
              ) : (
                <TokenInfoTab token={token} />
              )
            )}

            {isMobile && activeTab === TAB_TRADE && (
              tokenDoesNotExist ? (
                <Card className="bg-white/[0.02] border-white/10 p-6">
                  <div className="text-center">
                    <Lock className="w-16 h-16 mx-auto mb-4 text-white/20" />
                    <h3 className="text-lg font-bold text-white mb-2">
                      {t('trending.tokenSale.tradingNotAvailable')}
                    </h3>
                    <p className="text-white/60 text-sm mb-4">
                      {t('trending.tokenSale.tradingNotAvailableHint')}
                    </p>
                  </div>
                </Card>
              ) : (
                <TokenTradeTab
                  token={token}
                  isLoading={isLoading}
                  isTokenPending={isTokenPending}
                  onBuy={() => openTradeFor(true)}
                  onSell={() => openTradeFor(false)}
                />
              )
            )}

            {activeTab === TAB_CHAT && (
              <TokenFeedTab
                token={{
                  ...(token || {}),
                  symbol: tokenName,
                  name: tokenName,
                } as TokenDto}
                isMobile={isMobile}
                showComposer={showComposer}
                holdersOnly={holdersOnly}
                setHoldersOnly={setHoldersOnly}
                showTradePanels={showTradePanels}
                setShowTradePanels={setShowTradePanels}
              />
            )}

            {activeTab === TAB_TRANSACTIONS && (
              tokenDoesNotExist ? (
                <Card className="bg-white/[0.02] border-white/10 p-6">
                  <div className="text-center">
                    <Lock className="w-16 h-16 mx-auto mb-4 text-white/20" />
                    <h3 className="text-lg font-bold text-white mb-2">
                      {t('trending.tokenSale.noTransactionsYet')}
                    </h3>
                    <p className="text-white/60 text-sm mb-4">
                      {t('trending.tokenSale.noTransactionsYetHint')}
                    </p>
                  </div>
                </Card>
              ) : (
                <TokenTransactionsTab token={token} />
              )
            )}

            {activeTab === TAB_HOLDERS && (
              tokenDoesNotExist ? (
                <Card className="bg-white/[0.02] border-white/10 p-6">
                  <div className="text-center">
                    <Lock className="w-16 h-16 mx-auto mb-4 text-white/20" />
                    <h3 className="text-lg font-bold text-white mb-2">
                      {t('trending.tokenSale.noHoldersYet')}
                    </h3>
                    <p className="text-white/60 text-sm mb-4">
                      {t('trending.tokenSale.noHoldersYetHint')}
                    </p>
                  </div>
                </Card>
              ) : (
                <TokenHoldersTab token={token} />
              )
            )}

            {activeTab === TAB_VOTING && !tokenDoesNotExist && token && (
              <TokenVotingTab token={token} />
            )}
          </div>
        </div>

        {/* Desktop Sidebar (Right Column) */}
        {!isMobile && (
          <div className="lg:col-span-1 lg:col-start-3 flex flex-col gap-4 lg:sticky lg:top-6 self-start">
            {(() => {
              if (tokenDoesNotExist) {
                return (
                  <Card className="bg-white/[0.02] border-white/10 p-6">
                    <div className="text-center">
                      <div
                        className="w-20 h-20 mx-auto mb-4 rounded-2xl flex items-center justify-center"
                        style={{
                          background: 'linear-gradient(135deg, rgba(255, 107, 107, 0.15) 0%, rgba(78, 205, 196, 0.15) 100%)',
                          border: '1px solid rgba(255, 255, 255, 0.1)',
                        }}
                      >
                        <svg
                          className="w-10 h-10 text-white/40"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M12 4v16m8-8H4"
                          />
                        </svg>
                      </div>
                      <h3 className="text-lg font-bold text-white mb-2">
                        {t('trending.tokenSale.createToken')}
                      </h3>
                      <p className="text-white/60 text-sm mb-4">
                        {t('trending.tokenSale.createTokenSidebarHint')}
                      </p>
                      <Button
                        size="lg"
                        onClick={() => {
                          const truncatedName = (tokenName || '').slice(0, 20);
                          navigate(`/trends/create?tokenName=${encodeURIComponent(truncatedName)}`);
                        }}
                        className="w-full px-6 py-5 text-sm font-bold rounded-xl transition-all duration-300 hover:scale-105"
                        style={{
                          background: 'linear-gradient(135deg, var(--neon-teal) 0%, var(--neon-blue) 100%)',
                          color: '#0a0a0f',
                          border: 'none',
                        }}
                      >
                        Create This Token
                      </Button>
                    </div>
                  </Card>
                );
              }
              if (!token?.sale_address) return <TokenSaleSidebarSkeleton />;
              return (
                <>
                  {showTradePanels && <TokenTradeCard token={token} />}
                  <TokenEarnAePrompt />
                  <TokenSummary
                    showOverview={false}
                    token={token}
                  />
                  <TokenRanking token={token} />
                  {/* Communities (Nostr) — beside the Matrix feed, not replacing it. */}
                  <TokenCommunityChatButton
                    saleAddress={token.sale_address}
                    symbol={token.symbol}
                  />
                  {/* Quali.chat CTA - old design cards */}
                  <TokenChat
                    token={{
                      name: String(token.name || token.symbol || ''),
                      address: String((token as any).sale_address || (token as any).address || (token as any).token_address || ''),
                    }}
                    mode="ctaOnly"
                  />
                </>
              );
            })()}
          </div>
        )}
      </div>

      {/* Mobile Trading Modal */}
      {(showTradePanels && tradeActionSheet && token?.sale_address) && (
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
        title={`Share ${token?.name || token?.symbol || tokenName || 'Token'}`}
      />

      {isMobile && activeTab === TAB_CHAT && !showComposer && !tradeActionSheet && (
        <button
          type="button"
          onClick={() => setShowComposer(true)}
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-full shadow-lg transition-all duration-300 hover:shadow-xl hover:scale-105 active:scale-95"
          style={{
            background: 'linear-gradient(to right, var(--neon-teal), var(--neon-teal), #5eead4)',
            color: '#0a0a0f',
          }}
          aria-label={t('trending.tokenSale.addNewPost')}
          title={t('trending.tokenSale.addNewPost')}
        >
          <Plus className="w-5 h-5" style={{ color: '#0a0a0f' }} />
          <span className="text-sm font-semibold whitespace-nowrap" style={{ color: '#0a0a0f' }}>
            {t('trending.tokenSale.addNewPost')}
          </span>
        </button>
      )}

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

export default TokenSaleDetails;
