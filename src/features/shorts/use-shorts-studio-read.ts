import { useEffect, useState } from 'react';
import { request, ShortsApiError } from './api';
import { topicLabel } from './shorts-format';
import { errorText, showText, type ShortsText } from './shorts-text';

/**
 * Search knows topics by their API names. These are the ones that only match under a
 * translated name.
 */
export function translatedTopicMatches(q: string, topics: string[] = []) {
  const text = q.trim().toLowerCase();
  return topics.filter((topic) => text && topic !== 'All' && !topic.toLowerCase().includes(text)
    && topicLabel(topic).toLowerCase().includes(text));
}

export function studioContentQuery(search: string, days: number, topics?: string[]) {
  const params = new URLSearchParams(search);
  const status = params.get('status') || 'all';
  const sort = params.get('sort') || 'newest';
  const query = new URLSearchParams({
    q: (params.get('q') || '').trim(),
    days: String(days),
    status: ['all', 'published', 'draft', 'withdrawn'].includes(status) ? status : 'all',
    sort: ['newest', 'oldest', 'likes', 'likes-asc', 'views', 'views-asc'].includes(sort) ? sort : 'newest',
  });
  translatedTopicMatches(query.get('q')!, topics).forEach((topic) => query.append('searchTopic', topic));
  if (params.get('cursor')) query.set('cursor', params.get('cursor')!);
  return query.toString();
}

// Scope includes the wallet and deployment. Old responses must never populate a
// new account, period, filter or detail page, even if a transport ignores abort.
export function useShortsStudioRead<T>(
  path: string | undefined,
  token: string | undefined,
  scope: string,
  revision: number,
  refreshIntervalMs = 0,
) {
  const key = path && token ? JSON.stringify([path, token, scope]) : undefined;
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<{
    key: string; data?: T; error: ShortsText; loading: boolean;
  }>();
  useEffect(() => {
    if (!key || !path || !token) { setState(undefined); return undefined; }
    let active = true;
    const controller = new AbortController();
    setState((current) => ({
      key, data: current?.key === key ? current.data : undefined, error: '', loading: true,
    }));
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    let expired = false;
    const load = async () => {
      if (!active || reading || expired) return;
      if (!refreshIntervalMs || document.visibilityState !== 'hidden') {
        reading = true;
        try {
          const data = await request<T>(path, undefined, token, {
            signal: controller.signal, timeout: 30000,
          });
          if (active) {
            setState({
              key, data, error: '', loading: false,
            });
          }
        } catch (error) {
          expired = error instanceof ShortsApiError && error.status === 401;
          if (active) {
            setState((current) => ({
              key, data: current?.key === key ? current.data : undefined, loading: false, error: errorText(error, 'errors.studioPageFailed'),
            }));
          }
        } finally { reading = false; }
      }
      if (active && refreshIntervalMs > 0 && !expired) timer = setTimeout(load, refreshIntervalMs);
    };
    const resume = () => {
      if (document.visibilityState === 'hidden') return;
      clearTimeout(timer);
      load();
    };
    // Debounce searches; refresh the visible page without clearing its contents.
    timer = setTimeout(load, 150);
    if (refreshIntervalMs > 0) {
      document.addEventListener('visibilitychange', resume);
      window.addEventListener('online', resume);
    }
    return () => {
      active = false; clearTimeout(timer); controller.abort();
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [key, path, token, revision, retry, refreshIntervalMs]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data,
    error: showText(current?.error),
    loading: !!key && (!current || current.loading),
    retry: () => setRetry((value) => value + 1),
  };
}
