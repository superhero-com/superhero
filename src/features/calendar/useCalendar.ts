import { useCallback, useEffect, useState } from 'react';
import {
  CalendarStorageError, getItem, listItems, subscribeCalendar,
} from './store';
import type { CalendarItem } from './types';

type Loaded = { owner: string; items: CalendarItem[]; error?: CalendarStorageError };

/** The calendar of one wallet on this device, kept current across tabs. */
export function useCalendarItems(owner: string | undefined) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => subscribeCalendar(reload), [reload]);
  useEffect(() => {
    if (!owner) return undefined;
    let current = true;
    listItems(owner).then(
      (items) => { if (current) setLoaded({ owner, items }); },
      (error) => { if (current) setLoaded({ owner, items: [], error }); },
    );
    return () => { current = false; };
  }, [owner, revision]);
  const own = loaded && loaded.owner === owner ? loaded : undefined;
  return {
    items: own?.items ?? [], error: own?.error, loading: !!owner && !own, reload,
  };
}

/** `item` as the calendar has it now. The last one seen stays once it is deleted. */
export function useCalendarItem(item: CalendarItem) {
  const [current, setCurrent] = useState(item);
  const { id } = item;
  useEffect(() => {
    let mounted = true;
    const read = () => {
      getItem(id).then((next) => { if (mounted && next) setCurrent(next); }, () => {});
    };
    read();
    const stop = subscribeCalendar(read);
    return () => { mounted = false; stop(); };
  }, [id]);
  return current;
}

/** The time, often enough for an item to turn ready within seconds of its time. */
export function useNow(intervalMs = 5_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, intervalMs);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [intervalMs]);
  return now;
}
