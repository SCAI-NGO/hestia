// SPDX-License-Identifier: Apache-2.0

/** Where the SDK keeps its tokens. Values are plain objects, as `structuredClone` takes them. */
export interface TokenStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export type Locks = Pick<LockManager, 'request'>;

const database = 'hestia-client';
const table = 'entries';

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function run<T>(mode: IDBTransactionMode, work: (entries: IDBObjectStore) => IDBRequest<T>) {
  const opening = indexedDB.open(database, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(table);
  // Opened each time: a connection that is kept can be closed by the browser at any moment.
  const db = await settled(opening);
  try {
    // Strict: losing a refresh token that has just been renewed would end the access.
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

/** The default store: IndexedDB, shared by all tabs of the app's origin. */
export const indexedDbStore: TokenStore = {
  get: (key) => run<unknown>('readonly', (entries) => entries.get(key)),
  set: async (key, value) => {
    await run('readwrite', (entries) => entries.put(value, key));
  },
  delete: async (key) => {
    await run('readwrite', (entries) => entries.delete(key));
  },
};

/** Stands in for Web Locks where the browser has none. It knows only its own page, not the other tabs. */
export function pageLocks(): Locks {
  const last = new Map<string, Promise<unknown>>();
  const request = (name: string, work: () => unknown) => {
    const result = (last.get(name) ?? Promise.resolve()).then(work);
    last.set(
      name,
      result.catch(() => {}),
    );
    return result;
  };
  return { request: request as Locks['request'] };
}
