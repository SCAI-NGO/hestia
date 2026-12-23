// SPDX-License-Identifier: Apache-2.0
import { HestiaError, type OpenedRecord, type Records } from 'hestia-client';
import type { Keeper } from './keeper.ts';

export const collections = ['notes'] as const;
const ref = { collection: collections[0], key: 'note' };

/** What the server holds. `rev` is the revision to build on, if the person decides to. */
export type Found =
  | { readonly kind: 'none' }
  | { readonly kind: 'note'; readonly rev: number; readonly text: string }
  /** The note was there before, but the server no longer has it. */
  | { readonly kind: 'gone'; readonly rev: 0 }
  /** From before what this browser has seen. `text` is null if it does not open either. */
  | { readonly kind: 'older'; readonly rev: number; readonly text: string | null }
  /** Tampered with, or not written by this app. */
  | { readonly kind: 'unreadable'; readonly rev: number };

export type Saved = { readonly kind: 'saved'; readonly rev: number };

/** The one note, compared with what this browser has seen before. It decides nothing. The SDK encrypts. */
export class NoteStore {
  readonly #keeper: Keeper;
  readonly #records: Records;

  constructor(keeper: Keeper, records: Records) {
    this.#keeper = keeper;
    this.#records = records;
  }

  async load(): Promise<Found> {
    const seen = await this.#seen();
    const { records } = await this.#records.get([ref]);
    return this.#judge(records[0] ?? null, seen);
  }

  /** Writes on top of revision `base`. If the server has another one, nothing is written and that one comes back. */
  async save(text: string, base: number): Promise<Found | Saved> {
    const seen = await this.#seen();
    const { results } = await this.#records.write([{ ...ref, base, seen, value: { text } }]);
    const result = results[0];
    if (result?.status === 'ok') {
      await this.#saw(result.rev);
      return { kind: 'saved', rev: result.rev };
    }
    if (result?.status !== 'conflict') {
      throw new HestiaError('refused', 'The server gave an answer that makes no sense.');
    }
    const found = await this.#judge(result.current, seen);
    return found.kind === 'none' ? { kind: 'gone', rev: 0 } : found;
  }

  /** `seen` is from before the request: what another tab has saved since cannot be in this answer. */
  async #judge(record: OpenedRecord | null, seen: number): Promise<Found> {
    if (!record) return seen > 0 ? { kind: 'gone', rev: 0 } : { kind: 'none' };
    const { rev } = record;
    // This app deletes nothing, so a deletion is not its own.
    const value = record.state === 'ok' ? (record.value as { text?: unknown } | null) : null;
    const text = typeof value?.text === 'string' ? value.text : null;
    if (rev < seen) return { kind: 'older', rev, text };
    if (text === null) return { kind: 'unreadable', rev };
    // Only now: a server can claim any revision, but only the key's owner can write one.
    await this.#saw(rev);
    return { kind: 'note', rev, text };
  }

  async #seen(): Promise<number> {
    return (await this.#keeper.get('seen')) ?? 0;
  }

  #saw(rev: number): Promise<number> {
    return this.#keeper.update('seen', (seen = 0) => Math.max(seen, rev));
  }
}
