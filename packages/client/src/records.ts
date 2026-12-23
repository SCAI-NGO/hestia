// SPDX-License-Identifier: Apache-2.0
import type { RecordHead, StoredRecord, WriteItem, WriteResult } from 'hestia-protocol';
import { type Content, type Format, fromBase64url, toBase64url } from 'hestia-vault';
import { HestiaError } from './http.ts';
import type { RawRecords } from './raw-records.ts';
import type { Locks, TokenStore } from './store.ts';
import { translated } from './vault.ts';

export interface RecordRef {
  /** One of the `collections` given to `createHestia`. */
  readonly collection: string;
  /** What the app calls the record. The server never sees it. */
  readonly key: string;
}

export type Write = RecordRef & {
  /** The revision this builds on, 0 for a new record. */
  readonly base: number;
  /** The highest revision the app has seen of the record, if that is more: the new one will be higher still. */
  readonly seen?: number;
} & Content;

export type OpenedRecord = {
  /** What the server calls it. */
  readonly id: string;
  /** Grows with every write, but not by one. */
  readonly rev: number;
  readonly seq: number;
} & (
  | (RecordRef & { readonly state: 'ok'; readonly value: unknown })
  | (RecordRef & { readonly state: 'deleted' })
  /**
   * Changed by someone without the key, damaged, or from a newer version of the app: `collection` is null if it is none
   * of its `collections`. To replace it, write with its `rev` as `base`.
   */
  | { readonly state: 'unreadable'; readonly collection: string | null }
);

export type Written =
  | { readonly status: 'ok'; readonly rev: number; readonly seq: number }
  /** Another device was faster. `current` is what is there now, null if there is nothing. */
  | { readonly status: 'conflict'; readonly current: OpenedRecord | null }
  | { readonly status: 'not_written' };

/** What has changed, without its content. */
export interface Head extends Omit<RecordHead, 'collection'> {
  /** Null if it is none of the app's `collections`. */
  readonly collection: string | null;
}

/** One page of the change feed. */
export interface Changes<R> {
  readonly epoch: string;
  readonly records: R[];
  /** What to send as `since` next time. */
  readonly next: number;
  readonly more: boolean;
  /** Whoever comes with a lower `since`, 0 excepted, may have missed deletions and has to compare everything. */
  readonly oldest: number;
}

/** The app's records: JSON values, encrypted here. */
export interface Records {
  /**
   * Writes all items or none, at most `limits.batchItems`. With `mode: 'each'`, for bulk uploads, it writes those that
   * are not in conflict. A conflict is among the results, not an error. If the answer got lost, write the same again:
   * what is there already counts as written.
   */
  write(
    items: readonly Write[],
    options?: { mode?: 'all' | 'each' },
  ): Promise<{ epoch: string; results: Written[] }>;
  /** The records in the order asked, null for those the server does not have. At most `limits.batchItems`. */
  get(refs: readonly RecordRef[]): Promise<{ epoch: string; records: (OpenedRecord | null)[] }>;
  /**
   * One page of what has changed since the cursor `since`, 0 for everything. Keep `next` as the new cursor once the
   * page is dealt with, and go on while `more`. A cursor belongs to its `epoch`: with another one, start again at 0.
   */
  changes(options: { since: number; bodies?: true }): Promise<Changes<OpenedRecord>>;
  /** Without the content: `get` fetches what the device lacks. */
  changes(options: { since: number; bodies: false }): Promise<Changes<Head>>;
  /** The `id` of a record, to find it among heads. */
  idOf(collection: string, key: string): Promise<string>;
}

/** Where the SDK keeps what it needs itself. An app cannot use a name like it, and does not see what is there. */
export const linkCollection = 'hestia.links';

/** The number of `hestia-ref-v1`, which the server sees with each record. */
const envelope = 1;

export function recordsOf(
  raw: RawRecords,
  collections: readonly string[],
  format: () => Promise<Format>,
  nextStep: () => Promise<number>,
): Records {
  const nameIn = async (vault: Format) => {
    const ids = await Promise.all(collections.map((name) => vault.collectionId(name)));
    const names = new Map(ids.map((id, n) => [toBase64url(id), collections[n] as string]));
    return (id: string) => names.get(id) ?? null;
  };
  const refIn = async (vault: Format, { collection, key }: RecordRef) => {
    // Other devices would take it for something unreadable.
    if (!collections.includes(collection)) {
      throw new HestiaError('refused', `"${collection}" is not among the app's collections.`);
    }
    const ref = await vault.ref(collection, key);
    return { collection: toBase64url(ref.collection), id: toBase64url(ref.id) };
  };
  const open = async (
    vault: Format,
    { id, rev, seq, deleted, envelope: version, body }: StoredRecord,
    collection: string | null,
  ): Promise<OpenedRecord> => {
    const outside = { id, rev, seq };
    const opened =
      collection !== null && version === envelope
        ? await vault
            .open(collection, fromBase64url(id), rev, deleted, fromBase64url(body))
            .catch(() => null)
        : null;
    if (collection === null || !opened) return { ...outside, state: 'unreadable', collection };
    const { key } = opened;
    return 'deleted' in opened
      ? { ...outside, state: 'deleted', collection, key }
      : { ...outside, state: 'ok', collection, key, value: opened.value };
  };

  async function changes(options: { since: number; bodies?: true }): Promise<Changes<OpenedRecord>>;
  async function changes(options: { since: number; bodies: false }): Promise<Changes<Head>>;
  async function changes({ since, bodies = true }: { since: number; bodies?: boolean }) {
    const vault = await format();
    const nameOf = await nameIn(vault);
    const own = toBase64url(await vault.collectionId(linkCollection));
    const forApp = <R extends { collection: string }>(all: R[]) =>
      all.filter(({ collection }) => collection !== own);
    if (!bodies) {
      const page = await raw.changes({ since, bodies });
      const named = forApp(page.records).map((head) => ({
        ...head,
        collection: nameOf(head.collection),
      }));
      return { ...page, records: named };
    }
    const page = await raw.changes({ since });
    const opened = forApp(page.records).map((record) =>
      open(vault, record, nameOf(record.collection)),
    );
    return { ...page, records: await Promise.all(opened) };
  }

  return {
    async write(items, { mode = 'all' } = {}) {
      const vault = await format();
      const step = await nextStep();
      const sealed = await translated(() =>
        Promise.all(
          items.map(async (item): Promise<WriteItem> => {
            const { collection, key, base, seen = 0 } = item;
            const rev = Math.max(base, seen) + step;
            const deleted = 'deleted' in item;
            const names = await refIn(vault, item);
            const body = toBase64url(await vault.seal(collection, key, rev, item));
            return { ...names, base, rev, deleted, envelope, body };
          }),
        ),
      );
      const { epoch, results } = await raw.write(sealed, { mode });
      const written = await Promise.all(
        results.map(async (result, i): Promise<Written> => {
          const { collection, rev } = { ...items[i], ...sealed[i] } as WriteItem;
          if (result.status !== 'conflict') {
            return result.status === 'ok' ? { status: 'ok', rev, seq: result.seq } : result;
          }
          const name = items[i]?.collection ?? collection;
          return conflict(result, (record) => open(vault, record, name));
        }),
      );
      const repeated = written.map((result, i) => ownFrom(result, items[i] as Write));
      // One batch, one fate: it has arrived before if all of it is there.
      const all = mode === 'each' || repeated.every(({ status }) => status === 'ok');
      return { epoch, results: all ? repeated : written };
    },

    async get(refs) {
      const vault = await format();
      const names = await Promise.all(refs.map((ref) => refIn(vault, ref)));
      const { epoch, records } = await raw.get(names);
      const opened = records.map(
        (record, i) => record && open(vault, record, refs[i]?.collection ?? null),
      );
      return { epoch, records: await Promise.all(opened) };
    },

    changes,
    idOf: async (collection, key) => (await refIn(await format(), { collection, key })).id,
  };
}

/**
 * How far the next revision is above the last: a number that grows with every write of this device, and is kept before
 * anything is sent. A write whose answer was lost may be on the server all the same. The next one on the same base must
 * come out higher, or the server could bring the first one back later and pass it off as the newer one. The time would
 * do as well, but then the server would keep the time of every edit.
 */
export function stepsOf(store: TokenStore, locks: Locks, domain: string): () => Promise<number> {
  const place = `writes:${domain}`;
  return () =>
    locks.request(place, async () => {
      const step = (Number(await store.get(place)) || 0) + 1;
      await store.set(place, step);
      return step;
    }) as Promise<number>;
}

async function conflict(
  { current }: Extract<WriteResult, { status: 'conflict' }>,
  open: (record: StoredRecord) => Promise<OpenedRecord>,
): Promise<Written> {
  return { status: 'conflict', current: current && (await open(current)) };
}

/** A conflict with exactly what was to be written: our own write from before, or someone had the same thought. */
function ownFrom(result: Written, item: Write): Written {
  if (result.status !== 'conflict' || !result.current) return result;
  const { current } = result;
  // Below what the app has seen, it is a server that has gone back, whatever the content.
  if (current.rev <= item.base || current.rev < (item.seen ?? 0)) return result;
  const same =
    'deleted' in item
      ? current.state === 'deleted'
      : current.state === 'ok' && JSON.stringify(current.value) === JSON.stringify(item.value);
  return same ? { status: 'ok', rev: current.rev, seq: current.seq } : result;
}
