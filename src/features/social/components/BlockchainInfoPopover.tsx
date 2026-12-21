import React, {
  useCallback, useMemo, useRef, useState, ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { ShieldCheck, X } from 'lucide-react';
import { CONFIG } from '@/config';
import { cn } from '@/lib/utils';
import { useAeSdk } from '@/hooks/useAeSdk';
import { useTransactionStatus } from '@/hooks/useTransactionStatus';
import { confirmationsAt } from '@/utils/confirmations';

// Max finger travel (px) still treated as a tap rather than a scroll.
const TAP_MOVE_THRESHOLD = 10;

type BlockchainInfoPopoverProps = {
  txHash: string;
  createdAt?: string;
  sender?: string;
  contract?: string;
  postId?: string;
  className?: string;
  showLabel?: boolean;
  triggerContent?: ReactNode; // custom trigger content (e.g., timestamp text)
  triggerClassName?: string; // optional class for custom trigger
};

export const BlockchainInfoPopover = ({
  txHash,
  createdAt,
  sender,
  contract,
  postId,
  className,
  showLabel,
  triggerContent,
  triggerClassName,
}: BlockchainInfoPopoverProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  // On touch devices Radix's DropdownMenuTrigger opens on pointerdown, so a
  // finger that's really starting a scroll over this button pops the menu open.
  // For touch we suppress Radix's open-on-pointerdown and only toggle on a
  // genuine tap: a pointerup with no meaningful movement and no pointercancel
  // (the browser fires pointercancel the moment a scroll begins). Mouse input
  // keeps Radix's default behaviour.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchScrolledRef = useRef(false);

  const handleTriggerPointerDown = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.pointerType !== 'touch') return;
    e.preventDefault(); // stop Radix from opening on pointerdown
    touchStartRef.current = { x: e.clientX, y: e.clientY };
    touchScrolledRef.current = false;
  }, []);

  const handleTriggerPointerMove = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'touch' || !touchStartRef.current) return;
    const dx = Math.abs(e.clientX - touchStartRef.current.x);
    const dy = Math.abs(e.clientY - touchStartRef.current.y);
    if (dx > TAP_MOVE_THRESHOLD || dy > TAP_MOVE_THRESHOLD) {
      touchScrolledRef.current = true;
    }
  }, []);

  const handleTriggerPointerUp = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    const wasTap = touchStartRef.current && !touchScrolledRef.current;
    touchStartRef.current = null;
    if (wasTap) setOpen((prev) => !prev);
  }, []);

  const handleTriggerPointerCancel = useCallback(() => {
    // Scroll/gesture took over — never treat this as a tap.
    touchStartRef.current = null;
    touchScrolledRef.current = true;
  }, []);
  // Only fetch the on-chain status while the popover is open — the status is
  // only shown inside the dropdown, so fetching on mount would flood the feed
  // with one transaction request per visible post.
  const { status, loading, error } = useTransactionStatus(txHash, {
    enabled: !!txHash && open,
    refetchInterval: 8000,
  });
  const { currentBlockHeight } = useAeSdk();
  const confirmations = confirmationsAt(status?.blockNumber, currentBlockHeight);

  const explorerBase = useMemo(() => (CONFIG.EXPLORER_URL || 'https://aescan.io').replace(/\/$/, ''), []);
  const txUrl = useMemo(() => `${explorerBase}/transactions/${txHash}`, [explorerBase, txHash]);
  const senderUrl = useMemo(() => (sender ? `${explorerBase}/accounts/${sender}` : undefined), [explorerBase, sender]);
  const contractUrl = useMemo(() => (contract ? `${explorerBase}/contracts/${contract}` : undefined), [explorerBase, contract]);

  const shortHash = useMemo(() => `${txHash.slice(0, 6)}...${txHash.slice(-4)}`, [txHash]);
  const absoluteTime = createdAt ? new Date(createdAt).toLocaleString() : undefined;

  const handleCopy = useCallback(async (value: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Ignore clipboard errors
    }
  }, []);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            triggerContent
              ? cn('inline-flex items-center gap-1 bg-transparent border-0 px-0 py-0 h-auto min-h-0 min-w-0 text-white/70 hover:underline underline-offset-2 focus:outline-none focus-visible:outline-none ring-0 focus:ring-0 focus-visible:ring-0 shadow-none hover:shadow-none active:shadow-none', triggerClassName)
              : cn('inline-flex items-center justify-center gap-1 h-auto min-h-0 min-w-0 md:h-[28px] md:min-h-[28px] px-0 rounded-lg bg-transparent border-0 md:px-2.5 md:bg-white/[0.04] md:border md:border-white/10 md:hover:border-white/20', className),
          )}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={handleTriggerPointerDown}
          onPointerMove={handleTriggerPointerMove}
          onPointerUp={handleTriggerPointerUp}
          onPointerCancel={handleTriggerPointerCancel}
          aria-label={t('social.blockchainInfo.label')}
          title={t('social.blockchainInfo.label')}
        >
          {triggerContent || (
            <>
              <ShieldCheck className="w-[14px] h-[14px] opacity-80" strokeWidth={2.25} />
              {showLabel && (
                <span className="text-[11px] leading-none text-white/85">{t('social.blockchainInfo.onChain')}</span>
              )}
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="relative w-[360px] max-w-[92vw] p-3 rounded-xl border border-white/15 bg-black/80 backdrop-blur-md shadow-2xl text-white allow-small-controls">
        <button
          type="button"
          className="absolute right-2 top-2 md:hidden inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/10 border border-white/15 text-white hover:bg-white/15 transition-colors"
          aria-label={t('common.buttons.close')}
          onClick={(e) => { e.stopPropagation(); setOpen(false); }}
        >
          <X className="w-4 h-4" />
        </button>
        <div className="px-1 pb-2 flex items-center justify-between gap-2">
          <DropdownMenuLabel className="px-0 pb-0 text-[13px] font-semibold tracking-wide text-white/85">{t('social.blockchainInfo.storedOnChain')}</DropdownMenuLabel>
          <div className="ml-auto min-w-[48px] text-right">
            {loading && <span className="text-[11px] text-white/70">{t('common.messages.loading')}</span>}
            {error && <span className="text-[11px] text-red-300/90">!</span>}
          </div>
        </div>
        <div className="px-1 pb-2 flex items-center gap-2">
          {status?.confirmed && (
            <Badge className="border-green-500/30 bg-green-500/25 text-green-300">{t('social.blockchainInfo.mined')}</Badge>
          )}
          {confirmations != null && (
            <span className="text-xs text-white/80">
              {confirmations}
              {' '}
              {t('social.blockchainInfo.conf')}
            </span>
          )}
          {status?.blockNumber && (
            <span className="text-xs text-white/80">
              • #
              {status.blockNumber}
            </span>
          )}
        </div>
        <DropdownMenuSeparator className="bg-white/10" />
        <div className="px-1 py-2 grid gap-1.5">
          {absoluteTime && (
            <div className="grid grid-cols-[auto,1fr] items-center gap-2">
              <div className="text-xs text-white/70">{t('social.blockchainInfo.timestamp')}</div>
              <div className="text-xs text-white text-right min-h-0 font-semibold">{absoluteTime}</div>
            </div>
          )}
          <div className="grid grid-cols-[auto,1fr] items-center gap-2">
            <div className="text-xs text-white/70">{t('social.blockchainInfo.txHash')}</div>
            <div className="flex items-center justify-end gap-2 min-w-0">
              <a href={txUrl} target="_blank" rel="noreferrer" className="text-xs underline-offset-2 hover:underline text-[#0099FD] hover:text-[#0099FD] truncate" onClick={(e) => e.stopPropagation()}>{shortHash}</a>
              <button
                type="button"
                className="text-[11px] whitespace-nowrap opacity-80 hover:opacity-100 min-h-0 min-w-0 h-auto px-0 py-0 leading-none"
                onClick={(e) => handleCopy(txHash, e)}
              >
                {t('common.buttons.copy')}
              </button>
            </div>
          </div>
          {sender && (
            <div className="grid grid-cols-[auto,1fr] items-center gap-2">
              <div className="text-xs text-white/70">{t('social.blockchainInfo.sender')}</div>
              <div className="flex items-center justify-end gap-2 min-w-0">
                <a href={senderUrl} target="_blank" rel="noreferrer" className="text-xs underline-offset-2 hover:underline text-[#0099FD] hover:text-[#0099FD] truncate" onClick={(e) => e.stopPropagation()}>
                  {`${sender.slice(0, 6)}...${sender.slice(-4)}`}
                </a>
                <button
                  type="button"
                  className="text-[11px] whitespace-nowrap opacity-80 hover:opacity-100 min-h-0 min-w-0 h-auto px-0 py-0 leading-none"
                  onClick={(e) => handleCopy(sender!, e)}
                >
                  {t('common.buttons.copy')}
                </button>
              </div>
            </div>
          )}
          {contract && (
            <div className="grid grid-cols-[auto,1fr] items-center gap-2">
              <div className="text-xs text-white/70">{t('social.blockchainInfo.contract')}</div>
              <div className="flex items-center justify-end gap-2 min-w-0">
                <a href={contractUrl} target="_blank" rel="noreferrer" className="text-xs underline-offset-2 hover:underline text-[#0099FD] hover:text-[#0099FD] truncate" onClick={(e) => e.stopPropagation()}>
                  {`${contract.slice(0, 6)}...${contract.slice(-4)}`}
                </a>
                <button
                  type="button"
                  className="text-[11px] whitespace-nowrap opacity-80 hover:opacity-100 min-h-0 min-w-0 h-auto px-0 py-0 leading-none"
                  onClick={(e) => handleCopy(contract!, e)}
                >
                  {t('common.buttons.copy')}
                </button>
              </div>
            </div>
          )}
          {postId && (
            <div className="grid grid-cols-[auto,1fr] items-center gap-2">
              <div className="text-xs text-white/70">{t('social.blockchainInfo.postId')}</div>
              <div className="flex items-center justify-end gap-2 min-w-0">
                <div className="text-xs text-white/90 truncate min-h-0">{postId}</div>
                <button
                  type="button"
                  className="text-[11px] whitespace-nowrap opacity-80 hover:opacity-100 min-h-0 min-w-0 h-auto px-0 py-0 leading-none"
                  onClick={(e) => handleCopy(postId, e)}
                >
                  {t('common.buttons.copy')}
                </button>
              </div>
            </div>
          )}
        </div>
        <DropdownMenuSeparator className="bg-white/10" />
        <div className="px-1 py-2 flex items-center justify-between gap-2">
          <a href={txUrl} target="_blank" rel="noreferrer" className="text-xs inline-flex items-center gap-1 underline-offset-2 hover:underline text-[#0099FD] hover:text-[#0099FD]" onClick={(e) => e.stopPropagation()}>
            <span>{t('social.blockchainInfo.viewOnAescan')}</span>
            <span aria-hidden>↗</span>
          </a>
          {senderUrl && (
            <a href={senderUrl} target="_blank" rel="noreferrer" className="text-xs inline-flex items-center gap-1 underline-offset-2 hover:underline text-[#0099FD] hover:text-[#0099FD]" onClick={(e) => e.stopPropagation()}>
              <span>{t('social.blockchainInfo.sender')}</span>
              <span aria-hidden>↗</span>
            </a>
          )}
          {contractUrl && (
            <a href={contractUrl} target="_blank" rel="noreferrer" className="text-xs inline-flex items-center gap-1 underline-offset-2 hover:underline text-[#0099FD] hover:text-[#0099FD]" onClick={(e) => e.stopPropagation()}>
              <span>{t('social.blockchainInfo.contract')}</span>
              <span aria-hidden>↗</span>
            </a>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default BlockchainInfoPopover;
