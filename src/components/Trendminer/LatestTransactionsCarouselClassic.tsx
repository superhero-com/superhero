import React, {
  useLayoutEffect, useRef, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  useLatestTransactions,
} from '@/hooks/useLatestTransactions';
import { TX_FUNCTIONS } from '@/utils/constants';
import { Decimal } from '@/libs/decimal';
import AddressAvatar from '../AddressAvatar';
import './LatestTransactionsCarouselClassic.scss';

const MS_PER_CARD = 3000;
const skeletonKeys = Array.from({ length: 7 }, (_, index) => index);

const LatestTransactionsCarousel = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { latestTransactions } = useLatestTransactions();
  const count = latestTransactions.length;
  const trackRef = useRef<HTMLDivElement>(null);
  const previousFirst = useRef<(typeof latestTransactions)[number] | undefined>(undefined);
  const [repeatCount, setRepeatCount] = useState(0);

  // One lap includes a trailing gap. Only repeat enough cards to fill the
  // viewport while the end of the original row is passing through it.
  useLayoutEffect(() => {
    const track = trackRef.current;
    const viewport = track?.parentElement;
    if (!track || !viewport || !count) return undefined;

    const measure = () => {
      const width = track.offsetWidth;
      const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
      const visible = viewport.clientWidth;
      setRepeatCount(width - gap > visible ? Math.ceil(visible / (width / count)) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [count]);

  // The live feed prepends rows. Advance by the added slots before paint so
  // the card being read stays in place, even while the animation is paused.
  useLayoutEffect(() => {
    const previous = previousFirst.current;
    [previousFirst.current] = latestTransactions;
    const added = previous ? latestTransactions.indexOf(previous) : 0;
    if (added <= 0) return;
    const motion = trackRef.current?.getAnimations?.().find((entry) => (
      'animationName' in entry && entry.animationName === 'recent-activity-lap'
    ));
    if (motion && typeof motion.currentTime === 'number') {
      motion.currentTime += added * MS_PER_CARD;
    }
  }, [latestTransactions]);

  if (!latestTransactions.length) {
    // Show loading state with improved styling
    return (
      <div className="latest-transactions-carousel">
        <div className="transactions-carousel-container">
          <div className="transactions-loading">
            {skeletonKeys.map((key) => (
              <div key={key} className="transaction-skeleton">
                <div className="skeleton-content">
                  {/* Address Avatar & Address - First Row */}
                  <div className="skeleton-address-row">
                    <div className="skeleton-address-content">
                      <div className="skeleton-avatar" />
                      <div className="skeleton-address">
                        ak_••••••••••••••••
                      </div>
                    </div>
                  </div>

                  {/* Token Name - Second Row */}
                  <div className="skeleton-token-name">
                    {t('common.trendminer.latestTransactions.loadingTokenName')}
                  </div>

                  {/* Transaction Type and Volume - Third Row */}
                  <div className="skeleton-details-row">
                    <div className="skeleton-volume">
                      •••
                    </div>
                    <div className="skeleton-badge">
                      {t('common.trendminer.latestTransactions.loadingBadge')}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Transaction type mapping aligned with Vue component
  function getTransactionType(type: string) {
    switch (type) {
      case TX_FUNCTIONS.sell:
        return 'sold';
      case TX_FUNCTIONS.buy:
        return 'bought';
      case TX_FUNCTIONS.create_community:
        return 'created';
      default:
        return '';
    }
  }

  function getTransactionColor(type: string) {
    switch (type) {
      case TX_FUNCTIONS.sell:
        return 'error';
      case TX_FUNCTIONS.buy:
        return 'success';
      case TX_FUNCTIONS.create_community:
        return 'warning';
      default:
        return '';
    }
  }

  function getColorValues(colorType: string): {
    color: string;
    bg: string;
    border: string;
    cardBg: string;
    textGradient: string;
  } {
    switch (colorType) {
      case 'error':
        return {
          color: '#ef4444', // error/red
          bg: 'rgba(239,68,68,0.15)',
          border: 'rgba(239,68,68,0.35)',
          cardBg: 'linear-gradient(135deg, rgba(239,68,68,0.08), rgba(220,38,38,0.12))',
          textGradient: 'bg-gradient-to-r from-red-400 via-red-500 to-red-600',
        };
      case 'success':
        return {
          color: '#22c55e', // success/green
          bg: 'rgba(34,197,94,0.15)',
          border: 'rgba(34,197,94,0.35)',
          cardBg: 'linear-gradient(135deg, rgba(34,197,94,0.08), rgba(21,128,61,0.12))',
          textGradient: 'bg-gradient-to-r from-green-400 via-green-500 to-emerald-600',
        };
      case 'warning':
        return {
          color: '#f59e0b', // warning/orange
          bg: 'rgba(245,158,11,0.15)',
          border: 'rgba(245,158,11,0.35)',
          cardBg: 'linear-gradient(135deg, rgba(245,158,11,0.08), rgba(217,119,6,0.12))',
          textGradient: 'bg-gradient-to-r from-orange-400 via-amber-500 to-yellow-600',
        };
      default:
        return {
          color: '#6b7280',
          bg: 'rgba(107,114,128,0.15)',
          border: 'rgba(107,114,128,0.35)',
          cardBg: 'linear-gradient(135deg, rgba(107,114,128,0.08), rgba(75,85,99,0.12))',
          textGradient: 'bg-gradient-to-r from-purple-400 via-pink-400 to-purple-600',
        };
    }
  }

  function normalizeType(tx: any): {
    label: string;
    color: string;
    bg: string;
    border: string;
    cardBg: string;
    textGradient: string;
  } {
    const txType = String(
      tx?.type
      || tx?.tx_type
      || tx?.txType
      || tx?.action
      || tx?.function
      || tx?.fn
      || '',
    ).toLowerCase();

    const label = getTransactionType(txType);
    const colorType = getTransactionColor(txType);
    const colors = getColorValues(colorType);

    return {
      label: label.toUpperCase() || 'TX',
      ...colors,
    };
  }

  const renderItem = (item: any, repeated = false) => {
    const type = normalizeType(item);
    const tokenName = item.token?.name
      || item.token_name
      || item.name
      || item.symbol
      || 'Unknown';
    const saleAddress = item.token?.sale_address
      || item.sale_address
      || item.token_address
      || item.address;
    const volume = item.volume || item.amount?.ae || '0';

    const itemKey = item.tx_hash
      || item.id
      || `${saleAddress || 'item'}-${item.address || 'addr'}-${item.created_at || ''}`;

    return (
      <div
        key={itemKey}
        className="transaction-card"
        style={{
          background: type.cardBg,
        }}
        onClick={() => {
          if (saleAddress) {
            navigate(`/trends/tokens/${encodeURIComponent(tokenName)}`);
          }
        }}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && saleAddress) {
            navigate(`/trends/tokens/${encodeURIComponent(tokenName)}`);
          }
        }}
        role="button"
        tabIndex={repeated ? -1 : 0}
      >
        <div className="transaction-card-content">
          {/* Address Avatar & Address - First Row */}
          <div className="transaction-address-row">
            <div className="transaction-address-content">
              <div className="transaction-address-info">
                <AddressAvatar address={item.address} size={20} />
                <span>{`${item.address.slice(0, 7)}...${item.address.slice(-4)}`}</span>
              </div>
              <div
                className="transaction-type-badge"
                style={{
                  color: type.color,
                  backgroundColor: type.bg,
                  borderColor: type.border,
                  border: `1px solid ${type.border}`,
                }}
              >
                {type.label}
              </div>
            </div>
          </div>

          {/* Transaction Type and Volume - Third Row */}
          <div className="transaction-details-row">
            {Number(volume) > 0 && (
              <div className={`transaction-volume ${type.textGradient} bg-clip-text text-transparent`}>
                {Decimal.from(volume).shorten()}
              </div>
            )}
            <div className={`transaction-token-name ${type.textGradient} bg-clip-text text-transparent`}>
              {`#${tokenName}`}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="latest-transactions-carousel">
      <div className="transactions-carousel-container">
        <div
          ref={trackRef}
          className="transactions-carousel-track-smooth"
          data-loop={repeatCount > 0}
          style={{ '--lap-duration': `${count * MS_PER_CARD}ms` } as React.CSSProperties}
        >
          {latestTransactions.map((item) => renderItem(item))}
          {repeatCount > 0 && (
            <div className="transactions-carousel-repeat" aria-hidden="true">
              {latestTransactions.slice(0, repeatCount).map((item) => renderItem(item, true))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LatestTransactionsCarousel;
