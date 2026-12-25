/* eslint-disable import/no-extraneous-dependencies */
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { vi } from 'vitest';

export { IDBDatabase } from 'fake-indexeddb';

/** An empty device. Every store opened in the test shares it, as tabs and reloads do. */
export function installIndexedDb() {
  vi.stubGlobal('indexedDB', new IDBFactory());
}

/**
 * Makes the next write fail the way a full disk does: the browser accepts the request, then
 * cannot commit the transaction.
 */
export function fillDiskOnNextWrite() {
  const { put } = IDBObjectStore.prototype;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(
    function putThenFailToCommit(this: IDBObjectStore, ...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => {
        Object.assign(this.transaction, {
          error: new DOMException('The disk is full.', 'QuotaExceededError'),
        });
        this.transaction.abort();
      });
      return request;
    },
  );
}

/** Makes the next read fail, as a browser under memory pressure or with a broken profile does. */
export function failNextRead() {
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => {
    throw new DOMException('Could not read.', 'UnknownError');
  });
}
