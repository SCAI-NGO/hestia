// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from 'node:crypto';
import {
  BatchResponse,
  GetResponse,
  HeadsResponse,
  type StoredRecord,
  type WriteItem,
} from 'hestia-protocol';
import type { App } from './app.ts';
import { parse } from './connection.ts';

export const idOf = (text: string) =>
  createHash('sha256')
    .update(`hestia-probe:${text}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');

/** Random, as encrypted content is: it does not compress. */
export const content = (bytes: number) => randomBytes(bytes).toString('base64url');

type Change = { readonly body: string; readonly deleted?: boolean };

/**
 * Records that every run uses again. The server keeps a marker for each deleted record, so new names each time would
 * leave more behind with every run, and make the change feed slower to measure.
 */
export class Shelf {
  readonly collection: string;
  readonly #app: App;
  readonly #revisions = new Map<number, number>();
  readonly #written = new Set<number>();

  constructor(app: App, name: string) {
    this.#app = app;
    this.collection = idOf(name);
  }

  id(index: number): string {
    return idOf(`${this.collection}/${index}`);
  }

  revision(index: number): number {
    return this.#revisions.get(index) ?? 0;
  }

  /** Learns the revisions earlier runs have left. */
  async open(count: number): Promise<void> {
    for (let from = 0; from < count; from += 100) {
      const indexes = Array.from({ length: Math.min(100, count - from) }, (_, i) => from + i);
      const records = await this.get(indexes);
      indexes.forEach((index, i) => {
        this.#revisions.set(index, records[i]?.rev ?? 0);
      });
    }
  }

  item(index: number, { body, deleted = false }: Change): WriteItem {
    const base = this.revision(index);
    const { collection } = this;
    return { collection, id: this.id(index), base, rev: base + 1, deleted, envelope: 1, body };
  }

  /** The server's answer to `items`, also if it is a conflict. */
  async send(items: readonly WriteItem[], mode: 'all' | 'each' = 'all'): Promise<BatchResponse> {
    const call = { method: 'POST', body: { items, mode } } as const;
    const answer = await this.#app.ask('/records/batch', call, [200, 409]);
    return parse(BatchResponse, answer, '/records/batch');
  }

  /** Writes the records at `indexes` on top of what they are now. Returns the highest sequence number. */
  async write(indexes: readonly number[], change: Change): Promise<number> {
    const items = indexes.map((index) => this.item(index, change));
    const { results } = await this.send(items);
    let last = 0;
    results.forEach((result, i) => {
      const index = indexes[i] ?? 0;
      if (result.status !== 'ok') throw new Error(`writing a record: ${result.status}`);
      this.#revisions.set(index, items[i]?.rev ?? 0);
      this.#written.add(index);
      last = Math.max(last, result.seq);
    });
    return last;
  }

  async get(indexes: readonly number[]): Promise<(StoredRecord | null)[]> {
    const records = indexes.map((index) => ({ collection: this.collection, id: this.id(index) }));
    const answer = await this.#app.ask('/records/get', { method: 'POST', body: { records } });
    return (await parse(GetResponse, answer, '/records/get')).records;
  }

  /** Replaces what this run wrote by markers. */
  async clear(): Promise<void> {
    const indexes = [...this.#written];
    for (let from = 0; from < indexes.length; from += 100) {
      await this.write(indexes.slice(from, from + 100), { body: 'AAAA', deleted: true });
    }
    this.#written.clear();
  }
}

/** The end of the change feed: what comes later is new. */
export async function feedEnd(app: App): Promise<number> {
  let since = 0;
  while (true) {
    const path = `/records/changes?since=${since}&bodies=false`;
    const { next, more } = await parse(HeadsResponse, await app.ask(path), '/records/changes');
    since = next;
    if (!more) return since;
  }
}
