// SPDX-License-Identifier: Apache-2.0
import type { TokenStore } from 'hestia-client';

const table = 'entries';

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * A small key-value store in IndexedDB, in the form the SDK takes for its tokens. An app that is one device per
 * browser leaves it out: the SDK brings a store of its own. Here every device of `device.ts` gets one.
 */
export function storageOf(device: number): TokenStore {
  async function run<T>(mode: IDBTransactionMode, work: (all: IDBObjectStore) => IDBRequest<T>) {
    const opening = indexedDB.open(`hestia-playground-${device}`, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(table);
    const db = await settled(opening);
    try {
      // Strict: a renewed token that never reached the disk would end the access.
      const transaction = db.transaction(table, mode, { durability: 'strict' });
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      const [result] = await Promise.all([settled(work(transaction.objectStore(table))), done]);
      return result;
    } finally {
      db.close();
    }
  }
  return {
    get: (key) => run<unknown>('readonly', (all) => all.get(key)),
    set: async (key, value) => {
      await run('readwrite', (all) => all.put(value, key));
    },
    delete: async (key) => {
      await run('readwrite', (all) => all.delete(key));
    },
  };
}
