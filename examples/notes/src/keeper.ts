// SPDX-License-Identifier: Apache-2.0

/** What the app keeps in this browser. */
export interface Kept {
  /** The address of the person's server. */
  server: string;
  /** Without it the note cannot be read. The key's bytes are out of reach even for this app. */
  vault: { id: Uint8Array<ArrayBuffer>; key: CryptoKey };
  /** The highest revision of the note this browser has ever seen. */
  seen: number;
  /** The highest revision this browser has ever sealed a text under, whether or not it reached the server. */
  issued: number;
}

export interface Keeper {
  get<K extends keyof Kept>(key: K): Promise<Kept[K] | undefined>;
  /** Reads and writes in one step, so that two tabs cannot undo each other's change. Returns the new value. If `change` throws, nothing changes. */
  update<K extends keyof Kept>(
    key: K,
    change: (old: Kept[K] | undefined) => Kept[K],
  ): Promise<Kept[K]>;
}

const table = 'entries';

async function run(
  mode: IDBTransactionMode,
  work: (entries: IDBObjectStore, giveUp: (error: unknown) => void) => void,
): Promise<void> {
  const opening = indexedDB.open('notes-example', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(table);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      // Strict: a note sealed with a key that never reached the disk would be lost.
      const transaction = db.transaction(table, mode, { durability: 'strict' });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(table), (error) => {
        reject(error);
        transaction.abort();
      });
    });
  } finally {
    db.close();
  }
}

/** IndexedDB, since localStorage cannot hold a key that no script can read. */
export const browserKeeper: Keeper = {
  async get<K extends keyof Kept>(key: K) {
    let value: Kept[K] | undefined;
    await run('readonly', (entries) => {
      const reading = entries.get(key);
      reading.onsuccess = () => {
        value = reading.result;
      };
    });
    return value;
  },
  async update<K extends keyof Kept>(key: K, change: (old: Kept[K] | undefined) => Kept[K]) {
    let value: Kept[K] | undefined;
    await run('readwrite', (entries, giveUp) => {
      const reading = entries.get(key);
      reading.onsuccess = () => {
        try {
          value = change(reading.result);
          entries.put(value, key);
        } catch (error) {
          giveUp(error);
        }
      };
    });
    return value as Kept[K];
  },
};
