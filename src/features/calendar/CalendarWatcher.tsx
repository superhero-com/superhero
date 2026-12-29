import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { AlarmClock, X } from 'lucide-react';
import { articlePath } from '@/features/articles/article-link';
import { cachePublication } from '@/features/articles/cache-publication';
import { publishedArticle, type SentArticle } from '@/features/articles/share-post';
import { showPublishedPost } from '@/features/social/utils/publishedPost';
import { useAeSdk } from '@/hooks/useAeSdk';
import { getSentCall, type SentCall } from '@/libs/sendOnce';
import { decodeReturnValue, type TransactionReceipt } from '@/libs/sentTransaction';
import { refreshPost } from './automatic';
import { headingOf } from './ItemState';
import { releaseInterrupted, sendKey, settle } from './publish';
import { scheduleSessionAtom } from './schedule-api';
import { changeItem, goesOutAlone } from './store';
import { phaseOf } from './time';
import type { CalendarItem } from './types';
import { useCalendarItems, useNow } from './useCalendar';
import { useMomentLabel } from './useMomentLabel';
import type { SentCalendarPost } from './usePublish';
import './calendar-notice.css';

type Sent = SentCall<SentCalendarPost | SentArticle>;

const postIdOf = (receipt: TransactionReceipt) => `${String(decodeReturnValue(receipt, 'int'))}_v3`;

async function remind(item: CalendarItem, title: string, body: string) {
  // The first tab to say so shows it.
  const mine = await changeItem(item.id, (current) => (
    current.notifiedFor === current.at ? undefined : { ...current, notifiedFor: current.at }
  ));
  if (!mine) return;
  const options = { body, tag: `calendar:${item.id}`, data: { url: `/calendar?item=${item.id}` } };
  const registration = await navigator.serviceWorker?.getRegistration('/');
  if (registration) await registration.showNotification(title, options);
  else {
    const shown = new Notification(title, options);
    shown.onclick = () => { window.focus(); shown.close(); };
  }
}

/** On every page: says when an item is due, and follows the transactions of the calendar. */
export const CalendarWatcher = ({ owner }: { owner: string }) => {
  const { t } = useTranslation('calendar');
  const label = useMomentLabel();
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const { staticAeSdk } = useAeSdk();
  const node = staticAeSdk?.api;
  const { items } = useCalendarItems(owner);
  const now = useNow();
  const following = useRef(new Set<string>());

  useEffect(() => {
    if (!node) return;
    const sending = items.filter(({ status, id }) => (
      status === 'sending' && !following.current.has(id)
    ));
    sending.forEach((item) => {
      following.current.add(item.id);
      const follow = async () => {
        if (!getSentCall(sendKey(item.id))) { await releaseInterrupted(item.id); return; }
        const isArticle = item.content.kind === 'article';
        const pathOf = (sent: Sent, receipt: TransactionReceipt) => (isArticle
          ? articlePath(publishedArticle(sent as SentCall<SentArticle>, receipt).article.id)
          : `/post/${postIdOf(receipt)}`);
        const settled = await settle<SentCalendarPost | SentArticle>(item.id, node, pathOf);
        if (settled?.outcome.state !== 'confirmed') return;
        const sent = settled.sent as Sent;
        if (isArticle) {
          const call = sent as SentCall<SentArticle>;
          const { article, postId } = publishedArticle(call, settled.outcome.receipt);
          cachePublication(queryClient, article, call.details.document, postId, call.hash);
          return;
        }
        const { content, media, topic } = sent.details as SentCalendarPost;
        await showPublishedPost(queryClient, {
          id: postIdOf(settled.outcome.receipt),
          content,
          media,
          author: sent.account,
          hash: sent.hash,
          topic: topic ?? null,
          topics: topic ? [topic] : [],
        });
      };
      // Tried again at the next tick when the browser's storage was not there for it.
      follow().catch(() => {}).finally(() => following.current.delete(item.id));
    });
  }, [items, node, now, queryClient]);

  // Posts that go out by themselves: the server knows how they are doing.
  const session = useAtomValue(scheduleSessionAtom);
  const nextCheck = useRef(new Map<string, number>());
  useEffect(() => {
    if (!node) return;
    items.filter((item) => item.status === 'scheduled' && goesOutAlone(item)).forEach((item) => {
      const { id, at, auto } = item;
      if ((nextCheck.current.get(id) ?? 0) > now) return;
      const early = auto?.state === 'scheduled' && at > now;
      nextCheck.current.set(id, now + (early ? Math.min(at - now + 5_000, 300_000) : 20_000));
      refreshPost(id, node, session?.address === owner ? session.token : undefined).catch(() => {});
    });
  }, [items, node, now, owner, session]);

  const due = items.filter((item) => ['ready', 'missed'].includes(phaseOf(item, now)));
  const first = due.find((item) => phaseOf(item, now) === 'ready' && item.notifiedFor !== item.at);
  const reminding = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!first || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const key = `${first.id}:${first.at}`;
    if (reminding.current === key) return;
    reminding.current = key;
    remind(first, t('noticeOne'), headingOf(first.content)).catch(() => {});
  }, [first, t]);

  const noticed = due.filter((item) => item.dismissedFor !== item.at);
  if (!noticed.length || pathname === '/calendar') return null;
  const [item] = noticed;
  const one = noticed.length === 1;
  return (
    <aside className="cal-notice" role="status">
      <AlarmClock size={22} aria-hidden="true" />
      <div>
        <strong>{one ? t('noticeOne') : t('noticeMany', { count: noticed.length })}</strong>
        <span dir="auto">{one ? `${headingOf(item.content) || t('imagePost')} · ${label(item.at)}` : ''}</span>
      </div>
      <Link to={one ? `/calendar?item=${item.id}` : '/calendar'}>{t('noticeOpen')}</Link>
      <button
        type="button"
        aria-label={t('noticeClose')}
        onClick={() => noticed.forEach(({ id }) => {
          changeItem(id, (current) => ({ ...current, dismissedFor: current.at })).catch(() => {});
        })}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </aside>
  );
};
