// SPDX-License-Identifier: Apache-2.0
import { HestiaError, type Records, type StoredRecord } from 'hestia-client';
import type { Keeper } from './keeper.ts';
import type { Vault } from './vault.ts';

const collection = 'notes';
const key = 'note';
/** The version of the encryption format, visible to the server. */
const envelope = 1;

/** What the server holds. `rev` is the revision to build on, if the person decides to. */
export type Found =
  | { readonly kind: 'none' }
  | { readonly kind: 'note'; readonly rev: number; readonly text: string }
  /** The note was there before, but the server no longer has it. */
  | { readonly kind: 'gone'; readonly rev: 0 }
  /** From before what this browser has seen. `text` is null if it does not open either. */
  | {
      readonly kind: 'older';
      readonly rev: number;
      readonly seen: number;
      readonly text: string | null;
    }
  /** Tampered with, or not written by this app. A note under another key is not found at all: its ID differs. */
  | { readonly kind: 'unreadable'; readonly rev: number };

export type Saved = { readonly kind: 'saved'; readonly rev: number };

/** The one note: encrypted here, compared with what this browser has seen before. It decides nothing. */
export class NoteStore {
  readonly #vault: Vault;
  readonly #keeper: Keeper;
  readonly #records: Records;

  constructor(vault: Vault, keeper: Keeper, records: Records) {
    this.#vault = vault;
    this.#keeper = keeper;
    this.#records = records;
  }

  async load(): Promise<Found> {
    const seen = await this.#seen();
    const { records } = await this.#records.get([await this.#names()]);
    return this.#judge(records[0] ?? null, seen);
  }

  /** Writes on top of revision `base`. If the server has another one, nothing is written and that one comes back. */
  async save(text: string, base: number): Promise<Found | Saved> {
    const seen = await this.#seen();
    const rev = await this.#issue(Math.max(seen, base));
    const body = encode(await this.#vault.seal(collection, key, rev, { text }));
    const names = await this.#names();
    const { results } = await this.#records.write([
      { ...names, base, rev, deleted: false, envelope, body },
    ]);
    const result = results[0];
    if (result?.status === 'ok') {
      await this.#saw(rev);
      return { kind: 'saved', rev };
    }
    if (result?.status !== 'conflict') {
      throw new HestiaError('refused', 'The server gave an answer that makes no sense.');
    }
    const found = await this.#judge(result.current, seen);
    if (found.kind === 'none') return { kind: 'gone', rev: 0 };
    // Our own write from before, whose answer was lost. Or someone had the same thought: it makes no difference.
    if (found.kind === 'note' && found.text === text) return { kind: 'saved', rev: found.rev };
    return found;
  }

  /**
   * A revision no text was ever sealed under: one more than any seen, and than any sent. A write whose answer was lost
   * may have arrived, and with two texts under one revision the server could swap them unnoticed. It does not count as
   * seen, though: if it never arrived, the server would look as if it had gone back.
   */
  #issue(above: number): Promise<number> {
    return this.#keeper.update('issued', (issued = 0) => {
      const rev = Math.max(issued, above) + 1;
      if (!Number.isSafeInteger(rev)) {
        throw new HestiaError('refused', 'This note has used up its last revision.');
      }
      return rev;
    });
  }

  /** `seen` is from before the request: what another tab has saved since cannot be in this answer. */
  async #judge(record: StoredRecord | null, seen: number): Promise<Found> {
    if (!record) return seen > 0 ? { kind: 'gone', rev: 0 } : { kind: 'none' };
    const { rev } = record;
    const text = await this.#open(record);
    if (rev < seen) return { kind: 'older', rev, seen, text };
    if (text === null) return { kind: 'unreadable', rev };
    // Only now: a server can claim any revision, but only the key's owner can seal one.
    await this.#saw(rev);
    return { kind: 'note', rev, text };
  }

  async #open({ rev, deleted, envelope: version, body }: StoredRecord): Promise<string | null> {
    // This app deletes nothing, so a deletion is not its own.
    if (deleted || version !== envelope) return null;
    const value = await this.#vault.open(collection, key, rev, decode(body)).catch(() => null);
    const text = (value as { text?: unknown } | null)?.text;
    return typeof text === 'string' ? text : null;
  }

  async #seen(): Promise<number> {
    return (await this.#keeper.get('seen')) ?? 0;
  }

  #saw(rev: number): Promise<number> {
    return this.#keeper.update('seen', (seen = 0) => Math.max(seen, rev));
  }

  async #names() {
    const ref = await this.#vault.ref(collection, key);
    return { collection: encode(ref.collection), id: encode(ref.id) };
  }
}

const encode = (bytes: Uint8Array) => bytes.toBase64({ alphabet: 'base64url', omitPadding: true });
const decode = (text: string) => Uint8Array.fromBase64(text, { alphabet: 'base64url' });
