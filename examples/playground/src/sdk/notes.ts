// SPDX-License-Identifier: Apache-2.0

import type { Hestia, OpenedRecord, Write } from 'hestia-client';
import { limits } from 'hestia-client';
import type { SyncState } from './sync.ts';

const collection = 'notes';

export interface Note {
  /** Any text of the app's own. Hestia never sees it. */
  readonly key: string;
  readonly text: string;
  /** The revision this device has read; the next write builds on it. 0 for a note that is not on the server yet. */
  readonly rev: number;
}

/** What the server has instead. Without a text it was deleted, or does not open. */
export type Theirs = Omit<Note, 'text'> & { readonly text: string | null };
export type Saved =
  | { readonly kind: 'saved'; readonly rev: number }
  | { readonly kind: 'conflict'; readonly current: Theirs };

const textOf = (value: unknown): string | null =>
  // Another version of the app may have written it, so its shape is checked like any input.
  typeof value === 'object' && value !== null && 'text' in value && typeof value.text === 'string'
    ? value.text
    : null;

export const notesOf = (state: SyncState): Note[] =>
  state.items(collection).flatMap(({ key, rev, value }) => {
    const text = textOf(value);
    return text === null ? [] : [{ key, rev, text }];
  });

/** Writes only if `rev` is still the latest. Otherwise nothing happens, and the person decides. */
export async function saveNote(hestia: Hestia, { key, text, rev }: Note): Promise<Saved> {
  return write(hestia, { collection, key, base: rev, value: { text } });
}

/** A deletion is a write like any other: another device's newer text is not lost to it. */
export async function deleteNote(hestia: Hestia, { key, rev }: Note): Promise<Saved> {
  return write(hestia, { collection, key, base: rev, deleted: true });
}

async function write(hestia: Hestia, item: Write): Promise<Saved> {
  const { results } = await hestia.records.write([item]);
  const [result] = results;
  if (result?.status === 'ok') return { kind: 'saved', rev: result.rev };
  // One item alone is written or in conflict.
  if (result?.status !== 'conflict') throw new Error('Neither written nor in conflict.');
  return { kind: 'conflict', current: theirs(item.key, result.current) };
}

function theirs(key: string, current: OpenedRecord | null): Theirs {
  const text = current?.state === 'ok' ? textOf(current.value) : null;
  // Null: the server knows nothing of it, so the next write starts anew.
  return { key, text, rev: current?.rev ?? 0 };
}

/** Independent of each other, so `each`: what is in conflict stays behind, the rest is written. */
export async function writeMany(hestia: Hestia, count: number): Promise<void> {
  const items = Array.from({ length: count }, (_, i): Write => {
    const value = { text: `Made-up note ${i + 1} of ${count}` };
    return { collection, key: crypto.randomUUID(), base: 0, value };
  });
  await inBatches(hestia, items);
}

/** Returns how many stayed because they had changed meanwhile. */
export async function deleteAll(hestia: Hestia, notes: readonly Note[]): Promise<number> {
  return inBatches(
    hestia,
    notes.map(({ key, rev }): Write => ({ collection, key, base: rev, deleted: true })),
  );
}

async function inBatches(hestia: Hestia, items: Write[]): Promise<number> {
  let conflicts = 0;
  for (let from = 0; from < items.length; from += limits.batchItems) {
    const batch = items.slice(from, from + limits.batchItems);
    const { results } = await hestia.records.write(batch, { mode: 'each' });
    conflicts += results.filter(({ status }) => status === 'conflict').length;
  }
  return conflicts;
}
