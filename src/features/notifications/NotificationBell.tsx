/**
 * Production notification UI: a header bell + a chat-style dropdown panel.
 * Replaces the raw dev widget (no more `alert()` on live events).
 *
 * Behaviour:
 *   - Reads the shared feed via {@link useNotificationsContext} (one session for
 *     the whole app; safe to mount in several headers at once).
 *   - Not-connected → the panel shows a single "Turn on notifications" CTA, so the
 *     wallet-signature prompt only ever fires from a user gesture (never on load).
 *   - Each row deep-links to its subject (post, wallet, room) and marks itself
 *     read on click — see {@link getNotificationLink}.
 *   - The panel is portalled to <body>: header ancestors set `backdrop-filter`,
 *     which would otherwise make our `position: fixed` panel resolve against the
 *     header box instead of the viewport.
 */
import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Bell, Check, RefreshCw, X, ArrowUpRight,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import '../discovery/Story.css';
import './Inbox.css';
import moment from 'moment';
import AddressAvatar from '@/components/AddressAvatar';
import { useAeSdk } from '@/hooks';
import { useNotificationsContext } from './NotificationsContext';
import { getNotificationActor, getNotificationLink } from './notificationNavigation';
import type { FeedItem } from './notification-feed-client';

const PANEL_WIDTH = 418;
const filters = ['all', 'unread', 'social', 'rooms', 'money'];
function category(item: FeedItem) {
  const link = getNotificationLink(item);
  if (link === '/wallet' || item.type === 'tip-received') return 'money';
  if (item.type.startsWith('room-') || item.type === 'token-price-alert') return 'rooms';
  return 'social';
}
function destination(item: FeedItem) {
  const link = getNotificationLink(item);
  if (!link) return '';
  if (link === '/wallet') return 'viewMoney';
  if (link.startsWith('/post/')) return 'viewPost';
  if (link.startsWith('/users/')) return 'profile';
  return 'viewRoom';
}

const ACCENT = '#e6ff38';

const NotificationRow = ({
  item,
  onClick,
}: {
  item: FeedItem;
  onClick: (clicked: FeedItem) => void;
}) => {
  const { t } = useTranslation('discovery');
  const actor = getNotificationActor(item);
  const action = destination(item);
  const unread = !item.read_at;
  return (
    <button
      type="button"
      onClick={() => onClick(item)}
      className={`bell-row w-full text-left flex gap-3 px-4 py-3 transition-colors hover:bg-white/[0.06] focus:bg-white/[0.06] focus:outline-none ${
        unread ? 'bg-white/[0.03]' : ''
      }`}
    >
      <div className="relative flex-shrink-0">
        {actor ? (
          <AddressAvatar address={actor} size={40} />
        ) : (
          <span className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center">
            <Bell className="w-[18px] h-[18px] text-white/70" />
          </span>
        )}
        {unread && (
          <span
            className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#0f0f17]"
            style={{ background: ACCENT }}
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className={`text-[13px] leading-snug truncate ${
            unread ? 'font-semibold text-white' : 'font-medium text-white/80'
          }`}
        >
          {item.title}
        </div>
        <div className="text-[12px] leading-snug text-white/55 mt-0.5 line-clamp-2">
          {item.body}
        </div>
        <div className="bell-time">
          <time dateTime={item.created_at} title={moment(item.created_at).format('LLL')}>{moment(item.created_at).fromNow()}</time>
          {action && (
          <span>
            {t(action)}
            <ArrowUpRight size={13} aria-hidden />
          </span>
          )}
        </div>
      </div>
    </button>
  );
};

const NotificationBell = ({ className = '' }: { className?: string }) => {
  const { t } = useTranslation('discovery');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { activeAccount } = useAeSdk();
  const navigate = useNavigate();
  const {
    connected,
    connecting,
    error,
    items,
    unreadCount,
    pushState,
    pushSupported,
    connect,
    refresh,
    markRead,
    enablePush,
    disablePush,
  } = useNotificationsContext();

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [pulse, setPulse] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const prevUnread = useRef(unreadCount);

  const place = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(PANEL_WIDTH, window.innerWidth - 16);
    // Right-align the panel to the bell, then clamp inside the viewport.
    let left = r.right - width;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    setPos({ top: r.bottom + 8, left, width });
  }, []);

  const toggle = useCallback(() => {
    setOpen((v) => {
      const next = !v;
      if (next) {
        place();
        // Re-sync from REST on open. The socket is a best-effort layer that gives
        // up after a bounded number of failures (see RecoveryLadder), and this is
        // the only thing that keeps the panel from showing a frozen list until the
        // next reload. A no-op when no session is cached, so it cannot prompt.
        refresh().catch(() => {});
      }
      return next;
    });
  }, [place, refresh]);

  const close = useCallback(() => setOpen(false), []);
  useEffect(() => { setFilter('all'); setFailed(false); setOpen(false); }, [activeAccount]);
  useEffect(() => {
    if (open) panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  // Outside-click / Esc close; a resize would drift the fixed panel, so close it.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close(); btnRef.current?.focus(); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  // Subtle pulse ring when a new item arrives — the user-friendly replacement for
  // the old blocking alert().
  useEffect(() => {
    if (unreadCount > prevUnread.current) {
      setPulse(true);
      const timer = setTimeout(() => setPulse(false), 1200);
      prevUnread.current = unreadCount;
      return () => clearTimeout(timer);
    }
    prevUnread.current = unreadCount;
    return undefined;
  }, [unreadCount]);

  const onRowClick = useCallback(
    (item: FeedItem) => {
      if (!item.read_at) markRead([item.id]).catch(() => {});
      const link = getNotificationLink(item);
      close();
      if (link) navigate(link);
    },
    [markRead, navigate, close],
  );

  if (!activeAccount) return null;
  const visible = items.filter((item) => filter === 'all'
    || (filter === 'unread' ? !item.read_at : category(item) === filter));
  const update = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    try { await action(); } catch { setFailed(true); } finally { setBusy(false); }
  };

  // Show "Mark all read" whenever anything is unread — either a visible row OR
  // the server badge (unreadCount), which counts unread items beyond the loaded
  // page (feed limit=50). markRead() with no ids clears ALL unread server-side,
  // so the badge should never be strandable as non-zero with the button hidden.
  const canMarkAllRead = unreadCount > 0 || items.some((it) => !it.read_at);
  const showPushHint = connected
    && pushSupported
    && pushState !== 'subscribed'
    && pushState !== 'denied'
    && pushState !== 'unsupported'
    // The server has no VAPID key: the button could only fail.
    && pushState !== 'unconfigured';
  // Whoever can turn browser push on has to be able to turn it back off from the
  // same place; the OS-level permission alone can't be revoked from a web page.
  const showPushOff = connected && pushSupported && pushState === 'subscribed';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        // Announce the badge: a screen reader gets "Notifications" either way, so
        // the count is the only part a sighted user has that they don't.
        aria-label={
          connected && unreadCount > 0
            ? t('unreadCount', { n: unreadCount })
            : t('notifications')
        }
        aria-expanded={open}
        className={`bell-toggle relative flex items-center justify-center w-10 h-10 rounded-full border border-white/10 bg-white/5 text-[var(--standard-font-color)] transition-colors duration-200 hover:bg-white/10 cursor-pointer ${className}`}
      >
        <Bell className="w-[18px] h-[18px]" />
        {pulse && (
          <span
            className="absolute inset-0 rounded-full animate-ping"
            style={{ boxShadow: `0 0 0 2px ${ACCENT}` }}
          />
        )}
        {connected && unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#ff5b5b] text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open
        && pos
        && createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={t('notifications')}
            tabIndex={-1}
            className="bell-inbox fixed z-[2000] rounded-2xl border border-white/10 bg-[#0f0f17] shadow-[0_12px_40px_rgba(0,0,0,0.5)] flex flex-col overflow-hidden"
            style={{
              top: pos.top,
              left: pos.left,
              width: pos.width,
              maxHeight: `min(660px, calc(100dvh - ${pos.top + 12}px))`,
            }}
          >
            <div className="bell-top">
              <h2 className="bell-title">{t('notifications')}</h2>
              {connected && (
                <button type="button" aria-label={t('refresh')} disabled={busy} onClick={() => update(refresh)}><RefreshCw size={17} /></button>
              )}
              <button type="button" aria-label={t('close')} onClick={() => { close(); btnRef.current?.focus(); }}><X size={19} /></button>
            </div>
            <div className="bell-content">
              {!connected ? (
                <div className="bell-welcome">
                  <div className="strip-art strip-art--find" aria-hidden />
                  <p>{t('connectText')}</p>
                  <small>{t('connectNote')}</small>
                  <button type="button" disabled={connecting || busy} onClick={() => update(connect)}>
                    {t(connecting ? 'connecting' : 'enable')}
                  </button>
                </div>
              ) : (
                <>
                  <div className="bell-filters">
                    {filters.map((key) => (
                      <button key={key} type="button" aria-pressed={key === filter} onClick={() => setFilter(key)}>{t(key)}</button>
                    ))}
                  </div>
                  <div className="bell-meta">
                    <span role="status">{items.length === 50 ? t('latest') : t('count', { count: visible.length })}</span>
                    {canMarkAllRead && (
                      <button type="button" disabled={busy} onClick={() => update(() => markRead())}>
                        <Check size={15} />
                        {t('readAll')}
                      </button>
                    )}
                  </div>
                  {!visible.length && (
                    <div className="bell-empty">
                      <p>{t(items.length ? 'caught' : 'empty')}</p>
                      {filter === 'all'
                        ? <button type="button" onClick={() => { close(); navigate('/search'); }}>{t('find')}</button>
                        : <button type="button" onClick={() => setFilter('all')}>{t('showAll')}</button>}
                    </div>
                  )}
                  {visible.map((it) => (
                    <NotificationRow key={it.id} item={it} onClick={onRowClick} />
                  ))}
                </>
              )}
              {(error || failed) && <p className="bell-failure" role="alert">{error || t('failed')}</p>}
            </div>
            {(showPushHint || showPushOff) && (
              <div className="bell-push">
                {showPushOff && <small>{t('pushOn')}</small>}
                <button type="button" disabled={busy} onClick={() => update(showPushOff ? disablePush : enablePush)}>
                  <Bell size={15} />
                  {t(showPushOff ? 'pushOff' : 'push')}
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
};

export default NotificationBell;
