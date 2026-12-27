/* eslint-disable */
import { toAe } from '@aeternity/aepp-sdk';
import * as Dialog from '@radix-ui/react-dialog';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { DexTokenDto } from '../../../api/generated';
import { useAccount } from '../../../hooks/useAccount';
import { Decimal } from '../../../libs/decimal';
import { CONFIG } from '../../../config';
import Spinner from '../../Spinner';
import { BadgeCheck, ChevronDown, Coins, Search } from 'lucide-react';
import { resolveTokenByAddress, useCustomTokens } from '../hooks/useCustomTokens';
import { useTokenSearch } from '../hooks/useTokenSearch';
import { isActivelyTraded, isContractAddress, mergeTokens } from '../utils/tokenList';
import aeMark from '../../../svg/aeternity-mark.svg';

interface TokenSelectorProps {
  variant?: 'default' | 'swap' | 'pool';
  labelForTrigger?: string;
  label?: string;
  selected?: DexTokenDto | null;
  skipToken?: DexTokenDto | null;
  onSelect: (token: DexTokenDto) => void;
  exclude?: DexTokenDto[];
  disabled?: boolean;
  loading?: boolean;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  tokens: DexTokenDto[];
}

export default function TokenSelector({
  label,
  variant = 'default',
  labelForTrigger,
  selected,
  skipToken,
  onSelect,
  exclude = [],
  disabled = false,
  loading = false,
  searchValue = '',
  onSearchChange,
  tokens,
}: TokenSelectorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { aex9Balances, balance } = useAccount();
  const [showAllTokens, setShowAllTokens] = useState(false);
  const { customTokens, addCustomToken } = useCustomTokens();
  const { results: searchResults, loading: searching } = useTokenSearch(open ? searchValue : '');
  const pastedAddress = isContractAddress(searchValue) ? searchValue.trim() : '';
  const { data: pastedToken, isFetching: resolvingPasted } = useQuery({
    queryKey: ['dex-custom-token', pastedAddress],
    queryFn: () => resolveTokenByAddress(pastedAddress),
    enabled: open && !!pastedAddress && !tokens.some((token) => token.address === pastedAddress),
    staleTime: 5 * 60_000,
  });

  const filteredTokens = useMemo(() => {
    const term = searchValue.trim().toLowerCase();
    const excludeIds = exclude.map((t) => t.address);
    const candidates = term ? mergeTokens(tokens, searchResults) : tokens;
    const hideInactive = !term && !showAllTokens;

    return candidates.filter((token) => {
      if (hideInactive && !isActivelyTraded(token) && token.address !== selected?.address
        && !customTokens.some((custom) => custom.address === token.address)) {
        return false;
      }
      const matchesSearch = !term
        || token.symbol.toLowerCase().includes(term)
        || (token.name || '').toLowerCase().includes(term)
        || (token.address || '').toLowerCase().includes(term);
      const notExcluded = !excludeIds.includes(token.address);
      // Swap can also convert AE directly. Liquidity requires two distinct pool assets.
      if (variant !== 'swap'
        && ((skipToken?.address === CONFIG.DEX_WAE && token.address === 'AE')
        || (skipToken?.address === 'AE' && token.address === CONFIG.DEX_WAE))) return false;
      const notSkipped = !skipToken || token.address !== skipToken.address;
      return matchesSearch && notExcluded && notSkipped;
    });
  }, [variant, tokens, searchResults, searchValue, exclude, skipToken, showAllTokens, selected, customTokens]);

  const isVerified = (token: DexTokenDto) => token.is_ae || token.listed
    || token.address === CONFIG.DEX_WAE || token.address === CONFIG.DEX_AEETH;

  const handleSelect = (token: DexTokenDto) => {
    if (!token.is_ae && !tokens.some((item) => item.address === token.address)) {
      addCustomToken(token);
    }
    onSelect(token);
    setOpen(false);
    // Clear search when closing
    if (onSearchChange) {
      onSearchChange('');
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <div>
        {label && (
        <div className="text-xs text-white/60 font-semibold mb-1.5 normal-case tracking-wide">
          {label}
        </div>
        )}

        <div className="flex gap-2">
          <Dialog.Trigger asChild>
            <button
              type="button"
              aria-label={labelForTrigger ? `${labelForTrigger}: ${selected?.symbol || t('dex.bridge.selectToken')}` : undefined}
              disabled={disabled || loading}
              onClick={() => {
              // Clear search when opening dialog
                if (onSearchChange) {
                  onSearchChange('');
                }
              }}
              className={variant !== 'default' ? 'swap-asset-select' : `min-w-[120px] py-2.5 px-4 rounded-xl border border-white/10 text-sm font-semibold backdrop-blur-[10px] transition-all duration-300 ease-out flex items-center justify-center gap-2 normal-case ${
                disabled || loading
                  ? 'cursor-not-allowed opacity-50'
                  : 'cursor-pointer hover:-translate-y-0.5'
              } ${
                selected
                  ? 'bg-[#1161FE] text-white'
                  : 'bg-white/[0.05] text-white'
              }`}
            >
              {loading ? (
                <Spinner className="w-3.5 h-3.5" />
              ) : (
                <>
                  {variant !== 'default' && selected && (
                    <span className={`swap-asset-badge${selected.is_ae || selected.address === CONFIG.DEX_WAE ? ' is-ae' : ''}`} aria-hidden="true">
                      {selected.is_ae || selected.address === CONFIG.DEX_WAE ? <img src={aeMark} alt="" /> : selected.symbol.slice(0, 1)}
                    </span>
                  )}
                  <bdi>{selected ? `${selected.symbol}` : t('dex.bridge.selectToken')}</bdi>
                  {variant !== 'default' ? <ChevronDown aria-hidden="true" /> : <span className="opacity-70">▼</span>}
                </>
              )}
            </button>
          </Dialog.Trigger>
        </div>
      </div>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/90 backdrop-blur-xl z-[1000] animate-in fade-in duration-150" />
        <Dialog.Content className="exchange-picker fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-[rgba(20,20,28,0.98)] text-white border border-white/10 rounded-3xl p-4 sm:p-6 w-[95vw] max-w-md sm:max-w-[520px] max-h-[85vh] overflow-y-auto backdrop-blur-[20px] shadow-[0_20px_60px_rgba(0,0,0,0.6),_0_8px_32px_rgba(255,107,107,0.2)] z-[1001] animate-in slide-in-from-top-4 duration-200 outline-none">
          {/* Header */}
          <div className="flex justify-between items-center mb-4 sm:mb-5">
            <Dialog.Title className="font-bold text-lg sm:text-xl m-0">
              {t('dex.bridge.selectAToken')}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label={t('common.buttons.close')} className="p-2 rounded-xl bg-white/[0.05] border border-white/10 text-white cursor-pointer backdrop-blur-[10px] transition-all duration-300 ease-out text-base flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 hover:bg-red-400 hover:scale-110">
                ✕
              </button>
            </Dialog.Close>
          </div>

          <Dialog.Description className="exchange-review-note">
            {t('dex.lab.check')} {variant === 'swap' && t('dex.lab.picker')}
          </Dialog.Description>
          <div className="relative mb-4 sm:mb-5">
            <input
              placeholder={t('dex.tokenSelector.searchPlaceholder')}
              value={searchValue}
              onChange={(e) => onSearchChange?.(e.target.value)}
              autoFocus
              className="w-full py-3.5 pr-12 pl-4 rounded-2xl bg-white/[0.08] text-white border border-white/15 text-base backdrop-blur-[10px] transition-all duration-300 ease-out box-border focus:border-[#00ff9d] focus:shadow-[0_0_0_2px_rgba(0,255,157,0.2)] focus:outline-none"
            />
            <div className="absolute right-4 top-1/2 -translate-y-1/2 text-white/60">
              <Search size={18} aria-hidden="true" />
            </div>
          </div>

          {/* Custom Token Input */}
          {pastedAddress && !tokens.some((token) => token.address === pastedAddress) && (
          <div style={{
            marginBottom: 20,
            padding: 16,
            background: 'rgba(0, 255, 157, 0.1)',
            border: '1px solid rgba(0, 255, 157, 0.3)',
            borderRadius: 16,
          }}
          >
            <div style={{
              fontSize: 14,
              fontWeight: 600,
              color: 'var(--accent-color)',
              marginBottom: 8,
            }}
            >
              {t('dex.tokenSelector.addCustomToken')}
            </div>
            <div style={{
              fontSize: 12,
              color: 'var(--light-font-color)',
              marginBottom: 12,
            }}
            >
              {pastedToken && (
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--standard-font-color)', marginBottom: 4 }}>
                  {`${pastedToken.symbol} · ${pastedToken.name}`}
                </div>
              )}
              {t('dex.tokenSelector.addressLabel')}
              {' '}
              {pastedAddress}
              {!resolvingPasted && !pastedToken && (
                <div role="alert" style={{ marginTop: 6, color: '#efac83' }}>{t('dex.tokenSelector.tokenNotFound')}</div>
              )}
            </div>
            <button
              type="button"
              disabled={!pastedToken}
              onClick={() => {
                if (pastedToken) handleSelect(pastedToken);
              }}
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                background: 'var(--accent-color)',
                border: 'none',
                color: 'white',
                fontSize: 12,
                fontWeight: 600,
                cursor: pastedToken ? 'pointer' : 'not-allowed',
                opacity: pastedToken ? 1 : 0.5,
                transition: 'all 0.3s ease',
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.transform = 'translateY(-1px)';
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 255, 157, 0.4)';
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = 'none';
              }}
            >
              {resolvingPasted ? <Spinner className="w-3.5 h-3.5" /> : t('dex.tokenSelector.addToken')}
            </button>
          </div>
          )}

          {/* Section Header */}
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
            paddingBottom: 8,
            borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
          }}
          >
            <span style={{
              fontSize: 14,
              fontWeight: 600,
              color: 'var(--light-font-color)',
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
            }}
            >
              {t('dex.bridge.token')}
            </span>
            {!searchValue.trim() && (
              <button
                type="button"
                aria-pressed={showAllTokens}
                onClick={() => setShowAllTokens(!showAllTokens)}
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  background: 'rgba(255, 255, 255, 0.06)',
                  color: 'var(--standard-font-color)',
                  cursor: 'pointer',
                }}
              >
                {showAllTokens ? t('dex.tokenSelector.showActiveOnly') : t('dex.tokenSelector.showAllTokens')}
              </button>
            )}
            <span style={{
              fontSize: 14,
              fontWeight: 600,
              color: 'var(--light-font-color)',
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
            }}
            >
              {t('dex.tokenSelector.balanceAddress')}
            </span>
          </div>

          {/* Token List */}
          <div style={{
            display: 'grid',
            gap: 6,
            maxHeight: '350px',
            overflowY: 'auto',
            paddingRight: 4,
          }}
          >
            {filteredTokens.map((token) => (
              <button
                key={token.address}
                onClick={() => handleSelect(token)}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '14px 16px',
                  borderRadius: 12,
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  background: 'rgba(255, 255, 255, 0.04)',
                  color: 'var(--standard-font-color)',
                  cursor: 'pointer',
                  transition: 'all 0.3s ease',
                  backdropFilter: 'blur(10px)',
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.background = 'rgba(0, 255, 157, 0.15)';
                  e.currentTarget.style.transform = 'translateX(2px)';
                  e.currentTarget.style.borderColor = 'var(--accent-color)';
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
                  e.currentTarget.style.transform = 'translateX(0)';
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.08)';
                }}
              >
                <div style={{ textAlign: 'left' }}>
                  <div style={{
                    fontWeight: 700,
                    fontSize: 16,
                    marginBottom: 2,
                    color: 'var(--standard-font-color)',
                    textTransform: 'none',
                  }}
                  >
                    {token.symbol}
                    {isVerified(token) && (
                      <BadgeCheck
                        size={14}
                        aria-label={t('dex.tokenSelector.verified')}
                        style={{ display: 'inline', marginInlineStart: 4, verticalAlign: '-2px', color: '#4ea1ff' }}
                      />
                    )}
                  </div>
                  <div style={{
                    fontSize: 11,
                    color: 'var(--light-font-color)',
                    opacity: 0.8,
                  }}
                  >
                    {token.is_ae ? t('dex.tokenSelector.nativeToken') : (token.name || t('dex.bridge.token'))}
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: 'var(--standard-font-color)',
                    marginBottom: 2,
                  }}
                  >
                    {
                      token.is_ae
                        ? Decimal.from(toAe(balance)).prettify()
                        : Decimal.from(aex9Balances.find((b) => b?.contract_id === token.address)?.amount || 0).div(10 ** token.decimals).prettify()
                    }
                  </div>
                  <div style={{
                    fontSize: 10,
                    color: 'var(--light-font-color)',
                    fontFamily: 'monospace',
                    opacity: 0.6,
                    maxWidth: 120,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  >
                    {token.address.length > 15
                      ? `${token.address.slice(0, 6)}...${token.address.slice(-6)}`
                      : token.address}
                  </div>
                </div>
              </button>
            ))}

            {filteredTokens.length === 0 && !searchValue && (
            <div style={{
              textAlign: 'center',
              padding: '40px 20px',
              color: 'var(--light-font-color)',
              fontSize: 14,
            }}
            >
              <Coins size={32} style={{ margin: '0 auto 12px', opacity: 0.5 }} aria-hidden="true" />
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{t('dex.tokenSelector.noTokensAvailable')}</div>
              <div style={{ fontSize: 12, opacity: 0.8 }}>{t('dex.tokenSelector.tryAddingCustomToken')}</div>
            </div>
            )}

            {searching && filteredTokens.length === 0 && (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}><Spinner className="w-5 h-5" /></div>
            )}

            {filteredTokens.length === 0 && searchValue && !searching && !pastedAddress && (
            <div style={{
              textAlign: 'center',
              padding: '40px 20px',
              color: 'var(--light-font-color)',
              fontSize: 14,
            }}
            >
              <Search size={32} style={{ margin: '0 auto 12px', opacity: 0.5 }} aria-hidden="true" />
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{t('dex.noTokensFound')}</div>
              <div style={{ fontSize: 12, opacity: 0.8 }}>
                {t('dex.tokenSelector.tokenNotFoundHint')}
              </div>
            </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>

    </Dialog.Root>
  );
}
