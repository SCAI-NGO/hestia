// SPDX-License-Identifier: Apache-2.0
import type { Hestia, OpenedRecord } from 'hestia-client';

export interface Item {
  readonly key: string;
  readonly rev: number;
  readonly value: unknown;
}

export interface SyncState {
  /** Up to where this device has read. */
  readonly cursor: number;
  /** When the last look ended. */
  readonly at: Date | null;
  /** How many records the last look that found something has brought. */
  readonly received: number;
  readonly unreadable: number;
  /** Why the last run failed. What was read before stays. */
  readonly error?: unknown;
  /** What there is in a collection, by key. */
  items(collection: string): readonly Item[];
}

/**
 * Keeps this device up to date: "something has changed" comes from `onChange`, what it was from `records.changes`.
 *
 * All of it lives in memory and starts at 0 after a reload, which is enough for a few hundred records. An app that
 * keeps its data on the device keeps `cursor` and `epoch` beside it, and saves them together with each page.
 */
export class Sync {
  readonly #hestia: Hestia;
  readonly #listeners = new Set<() => void>();
  /** By `id`, since that is all a record that does not open still tells. */
  readonly #records = new Map<string, Extract<OpenedRecord, { state: 'ok' }>>();
  readonly #unreadable = new Set<string>();
  #epoch: string | undefined;
  #cursor = 0;
  #running: Promise<void> | undefined;
  #again = false;
  #state: SyncState = {
    cursor: 0,
    received: 0,
    at: null,
    unreadable: 0,
    items: () => [],
  };

  constructor(hestia: Hestia) {
    this.#hestia = hestia;
  }

  readonly state = () => this.#state;
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Listens for changes, the first of which comes at once. Returns what ends it. */
  start(): () => void {
    return this.#hestia.onChange(() => {
      // The error is in the state already, and the next signal tries again.
      this.pull().catch(() => {});
    });
  }

  /** One run at a time. A call while one is under way means: once more, since that one may have looked too early. */
  pull(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#run();
    return this.#running;
  }

  /**
   * Holds this device against the server by revision only, which costs little even for many records. After a doubt, or
   * for a first list that shows early while the contents follow with `records.get`.
   */
  async compare(): Promise<{ same: number; different: number }> {
    let same = 0;
    let different = 0;
    let since = 0;
    for (let more = true; more; ) {
      const page = await this.#hestia.records.changes({ since, bodies: false });
      for (const { id, rev, deleted } of page.records) {
        const here = this.#records.get(id);
        // Gone on both sides counts for nothing.
        if (deleted ? here : here?.rev !== rev) different++;
        else if (!deleted) same++;
      }
      since = page.next;
      more = page.more;
    }
    return { same, different };
  }

  async #run(): Promise<void> {
    let received = 0;
    try {
      do {
        this.#again = false;
        for (let more = true; more; ) {
          const page = await this.#hestia.records.changes({ since: this.#cursor });
          // Another epoch: the server was restored or set up anew, and its numbers mean something else now.
          // Below `oldest`: this device was away for so long that deletions are missing from the list.
          const restored = this.#epoch !== undefined && page.epoch !== this.#epoch;
          const tooOld = this.#cursor > 0 && this.#cursor < page.oldest;
          this.#epoch = page.epoch;
          if (restored || tooOld) {
            this.#cursor = 0;
            this.#records.clear();
            this.#unreadable.clear();
            continue;
          }
          for (const record of page.records) this.#take(record);
          received += page.records.length;
          this.#cursor = page.next;
          more = page.more;
        }
      } while (this.#again);
      // In the same breath as the last look at `#again`, or a call in between would be lost.
      this.#running = undefined;
      this.#tell({ received: received || this.#state.received, at: new Date() });
    } catch (error) {
      this.#running = undefined;
      this.#tell({ received, at: this.#state.at, error });
      throw error;
    }
  }

  #take(record: OpenedRecord): void {
    // One bad record must not hold up the others. What this device knew of it before stays.
    if (record.state === 'unreadable') {
      this.#unreadable.add(record.id);
      return;
    }
    this.#unreadable.delete(record.id);
    if (record.state === 'deleted') this.#records.delete(record.id);
    else this.#records.set(record.id, record);
  }

  #tell(run: Pick<SyncState, 'received' | 'at' | 'error'>): void {
    const all = [...this.#records.values()];
    this.#state = {
      ...run,
      cursor: this.#cursor,
      unreadable: this.#unreadable.size,
      items: (collection) => all.filter((record) => record.collection === collection),
    };
    for (const listener of this.#listeners) listener();
  }
}
