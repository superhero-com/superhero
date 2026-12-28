import { ConnectWalletButton } from '@/components/ConnectWalletButton';
import { DEFAULT_PAST_TIMEFRAME } from '@/utils/constants';
import { tokenPrice } from '@/features/trending/components/TokenRanking/ranking';
import { Decimal } from '@/libs/decimal';
import { formatFractionalPrice } from '@/utils/common';
import { useQuery } from '@tanstack/react-query';
import React, { Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CreateMenu } from './CreateMenu';
import { Menu } from './InkIcons';
import MobileMenuDrawer from './MobileMenuDrawer';
import Favicon from '../../../svg/favicon.svg?react';
import { HeaderLogo } from '../../../icons';
import { NotificationBell } from '../../../features/notifications';
import { TokensService } from '../../../api/generated/services/TokensService';
import { toTokenLookupParam } from '../../../utils/address';
import { useAeSdk } from '../../../hooks/useAeSdk';

const MobileAppHeader = () => {
  const { t } = useTranslation('common');
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { activeAccount } = useAeSdk();
  const [menuOpen, setMenuOpen] = useState(false);

  const tokenPathMatch = useMemo(() => pathname.match(/^\/trends\/tokens\/([^/?#]+)/i), [pathname]);
  const tokenNameParam = useMemo(() => {
    if (!tokenPathMatch) return '';
    const encoded = tokenPathMatch[1];
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }, [tokenPathMatch]);
  const isTokenDetail = Boolean(tokenNameParam);

  const { data: tokenData } = useQuery({
    queryKey: ['TokensService.findByAddress', tokenNameParam],
    queryFn: async () => {
      if (!tokenNameParam) return null;
      // A trend nobody has tokenized yet resolves to nothing, and react-query rejects an
      // `undefined` result outright — so say "no token" in the one way it accepts.
      return (await TokensService.findByAddress({
        address: toTokenLookupParam(tokenNameParam),
      })) ?? null;
    },
    enabled: Boolean(tokenNameParam),
    staleTime: 60 * 1000,
  });

  const period = tokenData?.performance?.[DEFAULT_PAST_TIMEFRAME];
  const change = period?.current_change_percent;
  const changePercent = change != null && Number.isFinite(change) ? change : null;
  const negative = period?.current_change_direction === 'down'
    || (period?.current_change_direction !== 'up' && (changePercent ?? 0) < 0);
  const price = tokenData ? tokenPrice(tokenData) : null;
  const priceText = price ? `${formatFractionalPrice(Decimal.from(price.toFixed())).number} AE` : '—';

  function onNavigateBack() {
    const state = (window.history?.state as any) || {};
    const canGoBack = typeof state.idx === 'number' ? state.idx > 0 : false;
    if (canGoBack) {
      navigate(-1);
    } else {
      navigate('/trends/tokens');
    }
  }

  return (
    <div
      className="mobile-app-header z-[1100] fixed top-0 left-0 right-0 w-full lg:hidden pt-[env(safe-area-inset-top)] h-[calc(var(--mobile-navigation-height)+env(safe-area-inset-top))] border-b"
      style={{
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        borderBottomColor: 'rgba(255, 255, 255, 0.14)',
        boxShadow: '0 6px 28px rgba(0,0,0,0.35)',
      }}
    >
      <div className="px-3 flex items-center gap-1 w-full max-[359px]:px-1 max-[359px]:gap-0 pt-[env(safe-area-inset-top)] h-[calc(var(--mobile-navigation-height)+env(safe-area-inset-top))] sm:px-2 sm:gap-1.5">
        {isTokenDetail ? (
          <>
            <button
              type="button"
              className="bg-transparent border-none text-[var(--standard-font-color)] flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg transition-all duration-200 cursor-pointer text-xl font-bold hover:bg-white/10 focus:bg-white/10 active:bg-white/20 active:scale-95"
              onClick={() => onNavigateBack()}
              aria-label={t('labels.back')}
            >
              ←
            </button>
            <div className="flex-1 min-w-0 grid grid-cols-[minmax(0,1fr)_auto] grid-rows-2 items-center gap-x-2">
              <div className="row-start-1 col-start-1 text-[13px] font-semibold text-white leading-tight truncate">
                {`#${String((tokenData as any)?.symbol || (tokenData as any)?.name || tokenNameParam || '').toUpperCase()}`}
              </div>
              <div className="row-start-2 col-start-1 flex items-center gap-3 text-[12px] text-white/70">
                <span dir="ltr" className="text-white/90">{priceText}</span>
                {changePercent != null && Math.abs(changePercent) >= 0.005 && (
                  <span className={`font-semibold tabular-nums ${negative ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {negative ? '▼' : '▲'}
                    {' '}
                    {Math.abs(changePercent).toFixed(2)}
                    %
                  </span>
                )}
              </div>
              {tokenData?.sale_address && (
                <button
                  type="button"
                  className="row-span-2 col-start-2 ml-1 px-3.5 py-2 rounded-md text-[13px] font-bold tracking-wide bg-[#e6ff38] text-black"
                  onClick={() => {
                    const params = new URLSearchParams(search);
                    params.set('showTrade', '1');
                    params.set('openTrade', '1');
                    navigate({ pathname, search: params.toString() });
                  }}
                  aria-label={t('aria.openTrade')}
                >
                  {t('buttons.trade')}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#70efed]"
              onClick={() => setMenuOpen(true)}
              aria-label={t('labels.openMenu')}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
            >
              <Menu aria-hidden="true" />
            </button>
            <Link
              to="/home"
              className="text-[var(--standard-font-color)] flex items-center min-h-[44px] min-w-[44px] no-underline hover:no-underline"
              style={{ textDecoration: 'none' }}
              aria-label={t('labels.superheroHome')}
            >
              <HeaderLogo className="hidden min-[470px]:block h-7 w-auto" />
              <Favicon className="min-[470px]:hidden h-7 w-7" aria-hidden="true" />
            </Link>
            <div className="flex-grow" />
            <CreateMenu compact />
            {activeAccount && <Suspense fallback={null}><NotificationBell /></Suspense>}
            {!activeAccount && <ConnectWalletButton className="sh-wallet--small" />}
          </>
        )}
      </div>
      <MobileMenuDrawer open={menuOpen} onOpenChange={setMenuOpen} />
    </div>
  );
};

export default MobileAppHeader;
