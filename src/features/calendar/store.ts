import type { CalendarItem, NewCalendarItem, StoredImage } from './types';

const DB_NAME = 'superhero-calendar';
const ITEMS = 'items';
const IMAGES = 'images';

/** The browser refused to store or read the calendar. Nothing was changed. */
export class CalendarStorageError extends Error {
  constructor(readonly code: 'unavailable' | 'full', options?: ErrorOptions) {
    super(`Calendar storage: ${code}`, options);
    this.name = 'CalendarStorageError';
  }
}

const storageError = (cause: unknown) => {
  if (cause instanceof CalendarStorageError) return cause;
  const full = (cause as { name?: string } | null)?.name === 'QuotaExceededError';
  return new CalendarStorageError(full ? 'full' : 'unavailable', { cause });
};

const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(DB_NAME);
const listeners = new Set<() => void>();
channel?.addEventListener('message', () => listeners.forEach((listener) => listener()));

/** Runs after a change to the calendar in this tab or another one. */
export function subscribeCalendar(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function changed() {
  listeners.forEach((listener) => listener());
  channel?.postMessage('changed');
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(ITEMS, { keyPath: 'id' }).createIndex('owner', 'owner');
      // Apart from the items, so that listing a month does not load every picture in it.
      open.result.createObjectStore(IMAGES);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('blocked'));
  });
}

/** One transaction over both stores. `run` only starts requests; the result is read at the end. */
async function transact<T>(
  mode: IDBTransactionMode,
  run: (items: IDBObjectStore, images: IDBObjectStore, done: (value: T) => void) => void,
): Promise<T> {
  let db: IDBDatabase | undefined;
  try {
    db = await openDb();
    const tx = db.transaction([ITEMS, IMAGES], mode);
    return await new Promise<T>((resolve, reject) => {
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      try {
        run(tx.objectStore(ITEMS), tx.objectStore(IMAGES), (value) => { result = value; });
      } catch (cause) {
        // Without this, what it already requested would still be stored.
        tx.abort();
        reject(cause);
      }
    });
  } catch (cause) {
    throw storageError(cause);
  } finally {
    db?.close();
  }
}

export async function listItems(owner: string): Promise<CalendarItem[]> {
  const items = await transact<CalendarItem[]>('readonly', (store, _images, done) => {
    const read = store.index('owner').getAll(owner);
    read.onsuccess = () => done(read.result);
  });
  return items.sort((a, b) => a.at - b.at || a.createdAt - b.createdAt);
}

export function getItem(id: string): Promise<CalendarItem | undefined> {
  return transact('readonly', (store, _images, done) => {
    const read = store.get(id);
    read.onsuccess = () => done(read.result);
  });
}

export async function getImages(id: string): Promise<StoredImage[]> {
  return await transact<StoredImage[] | undefined>('readonly', (_items, store, done) => {
    const read = store.get(id);
    read.onsuccess = () => done(read.result);
  }) ?? [];
}

export async function addItem(
  owner: string,
  item: NewCalendarItem,
  images: StoredImage[] = [],
): Promise<CalendarItem> {
  const saved: CalendarItem = {
    ...item,
    id: crypto.randomUUID(),
    owner,
    createdAt: Date.now(),
    imageCount: images.length,
    status: 'scheduled',
  };
  await transact<void>('readwrite', (items, store) => {
    items.add(saved);
    if (images.length) store.put(images, saved.id);
  });
  changed();
  return saved;
}

/**
 * Changes an item in one transaction, so two tabs can't both act on what they read. `change`
 * returns undefined to leave the item alone, and so does the result then.
 */
export async function changeItem(
  id: string,
  change: (item: CalendarItem) => CalendarItem | undefined,
  images?: StoredImage[],
): Promise<CalendarItem | undefined> {
  const saved = await transact<CalendarItem | undefined>('readwrite', (items, store, done) => {
    const read = items.get(id);
    read.onsuccess = () => {
      const next = read.result && change(read.result);
      if (!next) return;
      if (images) {
        next.imageCount = images.length;
        if (images.length) store.put(images, id);
        else store.delete(id);
      }
      items.put(next);
      done(next);
    };
  });
  if (saved) changed();
  return saved;
}

/** The server publishes this item, or may. Here it must not be published, changed or deleted. */
export const goesOutAlone = ({ auto }: Pick<CalendarItem, 'auto'>) => (
  !!auto && ['approving', 'awaiting_payment', 'scheduled', 'publishing'].includes(auto.state)
);

/** Changes the plan of an item that is not being published, and clears its last failure. */
export const editItem = (
  id: string,
  next: Partial<NewCalendarItem>,
  images?: StoredImage[],
) => changeItem(id, (item) => (
  item.status === 'scheduled' && !item.x && !goesOutAlone(item)
    ? {
      ...item, ...next, failure: undefined, auto: undefined,
    } : undefined
), images);

/** False when the item is being published or goes out by itself: deleting won't stop that. */
export async function deleteItem(id: string): Promise<boolean> {
  const deleted = await transact<boolean>('readwrite', (items, images, done) => {
    const read = items.get(id);
    read.onsuccess = () => {
      const item: CalendarItem | undefined = read.result;
      const open = item?.status === 'scheduled' && goesOutAlone(item);
      if (item?.status === 'sending' || open) { done(false); return; }
      items.delete(id);
      images.delete(id);
      done(true);
    };
  });
  if (deleted) changed();
  return deleted;
}
