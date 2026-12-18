import { v4 as uuid } from 'uuid';

type Reservation = { owner: string; expiresAt: number };
export type SubmissionGuard = <T>(run: () => T) => T | Promise<T>;

const LEASE_MS = 120_000;
const RENEW_MS = 15_000;
const STORE = 'reservations';

function changeReservation<T>(
  key: string,
  change: (reservation: Reservation | undefined, write: (reservation?: Reservation) => void) => T,
) {
  return new Promise<T>((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('Trade coordination is unavailable in this browser. Try another browser.'));
      return;
    }
    const open = indexedDB.open('superhero-trade-submissions', 1);
    let blocked = false;
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
    open.onblocked = () => {
      blocked = true;
      reject(new Error('Close other Superhero tabs and try again.'));
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      try {
        const transaction = database.transaction(STORE, 'readwrite', { durability: 'strict' });
        const store = transaction.objectStore(STORE);
        let result: T;
        let failure: unknown;
        transaction.oncomplete = () => {
          database.close();
          resolve(result);
        };
        transaction.onabort = () => {
          database.close();
          reject(failure ?? transaction.error ?? new Error('Trade coordination is unavailable. Try again.'));
        };
        const read = store.get(key);
        read.onsuccess = () => {
          try {
            result = change(read.result, (reservation) => {
              if (reservation) store.put(reservation, key);
              else store.delete(key);
            });
          } catch (error) {
            failure = error;
            transaction.abort();
          }
        };
      } catch (error) {
        database.close();
        reject(error);
      }
    };
  });
}

export async function reserveTradeMarket(key: string) {
  const owner = uuid();
  const renew = () => ({ owner, expiresAt: Date.now() + LEASE_MS });
  const reserved = await changeReservation(key, (current, write) => {
    if (current && current.expiresAt > Date.now()) return false;
    write(renew());
    return true;
  });
  if (!reserved) return undefined;

  const guard: SubmissionGuard = (run) => changeReservation(key, (current, write) => {
    if (current?.owner !== owner || current.expiresAt <= Date.now()) {
      throw new Error('This trade is no longer reserved. Review the trade and try again.');
    }
    // Save the broadcast journal while competing tabs are excluded by this transaction.
    const result = run();
    write(renew());
    return result;
  });
  const heartbeat = setInterval(() => {
    changeReservation(key, (current, write) => {
      if (current?.owner === owner && current.expiresAt > Date.now()) write(renew());
      else clearInterval(heartbeat);
    }).catch(() => clearInterval(heartbeat));
  }, RENEW_MS);
  const release = async () => {
    clearInterval(heartbeat);
    await changeReservation(key, (current, write) => {
      if (current?.owner === owner) write();
    });
  };
  return { guard, release };
}

export function whileMarketUnreserved<T>(key: string, busy: () => T, run: () => T) {
  return changeReservation(key, (current) => (
    current && current.expiresAt > Date.now() ? busy() : run()
  ));
}
