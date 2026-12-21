import { useMemo } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Gift } from 'lucide-react';
import { TRENDING_ENABLED } from '@/config';
import { useTranslation } from 'react-i18next';
import { usePointerHighlight } from '@/hooks/usePointerHighlight';
import WalletOverviewCard from '@/components/wallet/WalletOverviewCard';
import FeedRailSearch from '@/components/layout/FeedRailSearch';
import QuickActionsCard from '@/components/layout/QuickActionsCard';
import GetAeButton from '@/components/layout/GetAeButton';
import TopTradersCard from '@/components/layout/TopTradersCard';
import RewardsOnboarding from '@/components/onboarding/RewardsOnboarding';
import { REFER_EARN_ITEM } from '@/components/layout/app-header/navigationItems';
import { useCurrencies } from '@/hooks/useCurrencies';
import { useAccountBalances } from '../../hooks/useAccountBalances';
import { useAeSdk } from '../../hooks/useAeSdk';
import { useWallet } from '../../hooks';
import { useAddressByChainName } from '../../hooks/useChainName';

const RightRail = ({
  hidePriceSection = true,
}: {
  hidePriceSection?: boolean;
}) => {
  const { t } = useTranslation('common');
  const highlight = usePointerHighlight();
  const location = useLocation();
  const params = useParams();
  const isSocialHomeFeed = location.pathname === '/';
  /** Dedicated AE Price card: not on home feed (feed search uses its own panel). */
  const showAePricePanel = !hidePriceSection && !isSocialHomeFeed;
  const { activeAccount } = useAeSdk();
  const { currentCurrencyCode, setCurrentCurrency, currencyRates } = useCurrencies();

  // Resolve chain name if present
  const isChainName = params.address?.endsWith('.chain');
  const { address: resolvedAddress } = useAddressByChainName(
    isChainName ? params.address : undefined,
  );
  const effectiveProfileAddress = isChainName
    ? (resolvedAddress || undefined)
    : (params.address as string | undefined);

  // Check if we're on the user's own profile page
  const isOwnProfile = useMemo(() => {
    const isProfilePage = location.pathname.startsWith('/users/');
    if (!isProfilePage) return false;
    if (!activeAccount || !effectiveProfileAddress) return false;
    return effectiveProfileAddress === activeAccount;
  }, [location.pathname, effectiveProfileAddress, activeAccount]);
  const selectedCurrency = (currentCurrencyCode as any) as 'usd' | 'eur' | 'cny';
  const prices = useMemo(() => ({
    usd: (currencyRates as any)?.usd ?? null,
    eur: (currencyRates as any)?.eur ?? null,
    cny: (currencyRates as any)?.cny ?? null,
  }), [currencyRates]);

  const { address } = useWallet();
  const accountId = useMemo(
    () => activeAccount || address || '',
    [activeAccount, address],
  );
  useAccountBalances(accountId);

  // Note: loadAccountData() is automatically called by useAccountBalances hook
  // when accountId changes, so no manual call is needed here

  const formatPrice = (price: number, currency: string) => {
    const formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    });
    return formatter.format(price);
  };

  const railClassName = [
    'grid gap-4 h-fit min-w-0 scrollbar-thin scrollbar-track-white/[0.02]',
    'scrollbar-thumb-gradient-to-r scrollbar-thumb-from-pink-500/60',
    'scrollbar-thumb-via-[rgba(0,255,157,0.6)] scrollbar-thumb-to-pink-500/60',
    'scrollbar-thumb-rounded-[10px] scrollbar-thumb-border scrollbar-thumb-border-white/10',
    'hover:scrollbar-thumb-from-pink-500/80',
    'hover:scrollbar-thumb-via-[rgba(0,255,157,0.8)]',
    'hover:scrollbar-thumb-to-pink-500/80',
  ].join(' ');
  const walletRailCardClassName = [
    'bg-white/[0.03] border border-white/10 rounded-[20px] py-4',
    'px-4',
    'shadow-none transition-all duration-300 ease-in-out',
    'relative overflow-hidden',
  ].join(' ');
  const priceCardClassName = [
    'bg-white/[0.03] border border-white/10 rounded-[20px] p-4',
    'shadow-none transition-all duration-300 ease-in-out',
    'relative overflow-hidden',
  ].join(' ');

  return (
    <div id="right-rail-root" className={railClassName}>
      {/* Search on the home feed, with the gift next to it; the gift alone elsewhere. */}
      {(isSocialHomeFeed || TRENDING_ENABLED) && (
        <div className="flex items-start justify-end gap-2">
          {isSocialHomeFeed && (
            <div className="rail-card rail-search-card min-w-0 flex-1" {...highlight}>
              <FeedRailSearch />
            </div>
          )}
          {TRENDING_ENABLED && (
            <Link
              to={REFER_EARN_ITEM.path!}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-solid border-white/15 text-[var(--standard-font-color)] no-underline transition-colors hover:bg-white/10 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5d88ff]"
              style={{ textDecoration: 'none' }}
              aria-label={t('nav.earnRewards')}
              title={t('nav.earnRewards')}
            >
              <Gift className="h-5 w-5" aria-hidden="true" />
            </Link>
          )}
        </div>
      )}

      {/* Onboarding nudge — placed below the search bar so users can continue account setup. */}
      <RewardsOnboarding variant="rail" />

      {/* AE price, plus the wallet under it once signed in - hidden on own profile */}
      {!isOwnProfile && (
        <WalletOverviewCard
          key={activeAccount}
          selectedCurrency={selectedCurrency}
          prices={prices}
          className={activeAccount ? walletRailCardClassName : undefined}
        />
      )}

      {/* Enhanced Price Section (via hidePriceSection;
      omitted on home — feed search is its own panel) */}
      {showAePricePanel && (
        <div className={priceCardClassName}>
          <div className="flex items-center gap-3 mb-4">
            <span className="text-xl drop-shadow-[0_2px_4px_rgba(0,0,0,0.3)]">
              📈
            </span>
            <h4 className="m-0 text-base font-bold text-[var(--standard-font-color)] flex-1">
              {t('rightRail.aePrice')}
            </h4>
            <div className="flex gap-1">
              {(['usd', 'eur', 'cny'] as const).map((currency) => (
                <button
                  type="button"
                  key={currency}
                  className={`bg-white/5 border border-white/10 rounded-md px-2 py-1 text-[10px] cursor-pointer transition-all duration-200 hover:bg-white/10 ${
                    selectedCurrency === currency
                      ? 'bg-[var(--neon-teal)] text-white border-[var(--neon-teal)]'
                      : 'text-[var(--light-font-color)]'
                  }`}
                  onClick={() => setCurrentCurrency(currency as any)}
                >
                  {currency.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-4">
              <div>
                <div className="text-xl font-bold text-[var(--standard-font-color)] mb-1">
                  {prices?.[selectedCurrency]
                    ? formatPrice(prices[selectedCurrency], selectedCurrency)
                    : '-'}
                </div>
                <div className="text-xs font-semibold">
                  {/* 24h stats removed: market-data endpoint is not available right now */}
                </div>
              </div>
              <div className="flex-shrink-0">
                {/* Sparkline removed: price from AePricePollingProvider */}
              </div>
            </div>

            <div className="grid gap-2">
              <div className="flex justify-between items-center py-2 border-b border-white/5 last:border-b-0">
                <span className="text-[11px] text-[var(--light-font-color)] uppercase tracking-wide">
                  {t('layout.marketCap')}
                </span>
                <span className="text-[11px] text-[var(--standard-font-color)] font-semibold">
                  -
                </span>
              </div>
              <div className="flex justify-between items-center py-2 border-b border-white/5 last:border-b-0">
                <span className="text-[11px] text-[var(--light-font-color)] uppercase tracking-wide">
                  {t('rightRail.volume24h')}
                </span>
                <span className="text-[11px] text-[var(--standard-font-color)] font-semibold">
                  -
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <GetAeButton />
      <TopTradersCard />

      <QuickActionsCard />
    </div>
  );
};

export default RightRail;
