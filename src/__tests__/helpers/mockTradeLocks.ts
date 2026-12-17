// eslint-disable-next-line import/no-extraneous-dependencies
import { vi } from 'vitest';

/** One tab's Web Locks, each held exclusively: a request either gives up or waits its turn. */
export function installTradeLocks() {
  const held = new Map<string, Promise<void>>();
  const locks = {
    async request<T>(
      name: string,
      options: LockOptions,
      callback: (lock: Lock | null) => T | Promise<T>,
    ) {
      while (held.has(name)) {
        if (options.ifAvailable) return callback(null);
        const { signal } = options;
        signal?.throwIfAborted();
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve, reject) => {
          const abort = () => reject(signal?.reason);
          signal?.addEventListener('abort', abort, { once: true });
          held.get(name)!.then(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
          });
        });
      }
      let release = () => {};
      held.set(name, new Promise<void>((resolve) => { release = resolve; }));
      try {
        return await callback({ name, mode: options.mode ?? 'exclusive' });
      } finally {
        held.delete(name);
        release();
      }
    },
  };
  vi.stubGlobal('navigator', new Proxy(navigator, {
    get(target, key) {
      return key === 'locks' ? locks : Reflect.get(target, key, target);
    },
  }));
}
