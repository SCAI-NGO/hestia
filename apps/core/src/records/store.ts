// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import {
  answerBytes,
  type BatchRequest,
  type ChangesResponse,
  type FeedState,
  type GetRequest,
  type HeadsResponse,
  pageBytes,
  pageHeads,
  pageRecords,
  type StoredRecord,
  type WriteItem,
  type WriteResult,
} from 'hestia-protocol';
import { ApiError } from '../http/errors.ts';
import { endless, type Room, withRoom } from '../storage/room.ts';

/** Where records live: from the token, never from the request. */
export interface RecordScope {
  readonly space: string;
  readonly domain: string;
}

type RecordRef = GetRequest['records'][number];
type Key = [space: string, domain: string, collection: Uint8Array, id: Uint8Array];

interface Row {
  readonly rev: number;
  readonly seq: number;
  readonly deleted: number;
  readonly envelope: number;
  readonly body: Uint8Array;
}

interface HeadRow {
  readonly collection: Uint8Array;
  readonly id: Uint8Array;
  readonly rev: number;
  readonly seq: number;
  readonly deleted: number;
}

const whereKey = 'WHERE space = ? AND domain = ? AND collection = ? AND id = ?';
const decode = (text: string) => Buffer.from(text, 'base64url');
const encode = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('base64url');
const keyOf = ({ space, domain }: RecordScope, { collection, id }: RecordRef): Key => [
  space,
  domain,
  decode(collection),
  decode(id),
];

/** The records in the order asked, null for the missing. Throws `answer_too_large`. */
export function getRecords(
  db: Database,
  scope: RecordScope,
  refs: readonly RecordRef[],
): (StoredRecord | null)[] {
  const keys = refs.map((ref) => keyOf(scope, ref));
  // One transaction, so that what was measured is what is loaded.
  return db.transaction(() => {
    const size = db.query<{ bytes: number }, Key>(
      `SELECT length(body) AS bytes FROM records ${whereKey}`,
    );
    const total = keys.reduce((sum, key) => sum + (size.get(...key)?.bytes ?? 0), 0);
    if (total > answerBytes) {
      throw new ApiError(
        413,
        'answer_too_large',
        'The answer would be too large. Send fewer records at a time.',
      );
    }
    const find = db.query<Row, Key>(
      `SELECT rev, seq, deleted, envelope, body FROM records ${whereKey}`,
    );
    return refs.map(({ collection, id }, i) => {
      const row = find.get(...(keys[i] as Key));
      return (
        row && {
          collection,
          id,
          rev: row.rev,
          seq: row.seq,
          deleted: row.deleted === 1,
          envelope: row.envelope,
          body: encode(row.body),
        }
      );
    });
  })();
}

type Page<T> = Omit<T, 'epoch'>;

/** Of the whole database, unless this app's data was deleted since: then it has one of its own. */
export const epochOf = (db: Database, { space, domain }: RecordScope) =>
  db
    .query<{ epoch: string }, [string, string]>(
      `SELECT coalesce((SELECT epoch FROM sequences WHERE space = ? AND domain = ?), epoch) AS epoch
       FROM meta`,
    )
    .get(space, domain)?.epoch as string;

/** Up to where this space and domain have been written. */
export function feedState(db: Database, scope: RecordScope): FeedState {
  const row = db
    .query<{ last: number }, [string, string]>(
      'SELECT last FROM sequences WHERE space = ? AND domain = ?',
    )
    .get(scope.space, scope.domain);
  return { epoch: epochOf(db, scope), seq: row?.last ?? 0 };
}

/**
 * One page of what has a higher `seq` than `since`, in that order. A record has one entry, its latest state, so one
 * that changes while a device is paging moves to a later page and is never skipped.
 */
export function readChanges(
  db: Database,
  { space, domain }: RecordScope,
  since: number,
  bodies: boolean,
): Page<ChangesResponse> | Page<HeadsResponse> {
  const limit = bodies ? pageRecords : pageHeads;
  const from = `FROM records WHERE space = ? AND domain = ? AND seq > ?`;
  // One transaction, so that what was measured is what is loaded.
  return db.transaction(() => {
    const rows = db
      .query<HeadRow & { bytes: number }, [string, string, number, number]>(
        // The length of a body is known without reading it.
        `SELECT collection, id, rev, seq, deleted, length(body) AS bytes ${from}
         ORDER BY seq LIMIT ?`,
      )
      .all(space, domain, since, limit + 1);
    let count = Math.min(rows.length, limit);
    if (bodies) {
      let total = 0;
      const over = rows.findIndex(({ bytes }) => {
        total += bytes;
        return total > pageBytes;
      });
      // The first goes whatever its size, or a device would never get past it.
      if (over !== -1) count = Math.min(count, Math.max(over, 1));
    }
    const heads = rows.slice(0, count).map(({ collection, id, rev, seq, deleted }) => ({
      collection: encode(collection),
      id: encode(id),
      rev,
      seq,
      deleted: deleted === 1,
    }));
    const next = heads.at(-1)?.seq ?? since;
    // Until deletion markers expire, nobody can have missed one.
    const rest = { next, more: rows.length > count, oldest: 0 };
    if (!bodies) return { records: heads, ...rest };
    const contents = db
      .query<{ envelope: number; body: Uint8Array }, [string, string, number, number]>(
        `SELECT envelope, body ${from} AND seq <= ? ORDER BY seq`,
      )
      .all(space, domain, since, next);
    const records = heads.map((head, i) => {
      const { envelope, body } = contents[i] as (typeof contents)[number];
      return { ...head, envelope, body: encode(body) };
    });
    return { records, ...rest };
  })();
}

/**
 * Writes the items that build on the current revision; with `mode` `all` only if every one does. The caller has checked
 * that each `rev` is above its `base` and that no record appears twice. `today` is the day since 1970, for the expiry
 * of deletions. Throws `answer_too_large` if the records in conflict do not fit into one answer; nothing is written
 * then either. The same goes for `room`: with too little of it, nothing is written.
 */
export function applyBatch(
  db: Database,
  scope: RecordScope,
  items: readonly WriteItem[],
  today: number,
  mode: BatchRequest['mode'] = 'all',
  room: Room = endless,
): WriteResult[] {
  const keys = items.map((item) => keyOf(scope, item));
  // Immediate: nobody may write between our comparing the revisions and our writing.
  return db
    .transaction((): WriteResult[] => {
      const revision = db.query<{ rev: number }, Key>(`SELECT rev FROM records ${whereKey}`);
      const conflicts = items.filter(
        (item, i) => (revision.get(...(keys[i] as Key))?.rev ?? 0) !== item.base,
      );
      const found = getRecords(db, scope, conflicts);
      const current = new Map(conflicts.map((item, i) => [item, found[i] ?? null]));
      const conflictOf = (item: WriteItem): WriteResult | undefined => {
        const record = current.get(item);
        return record === undefined ? undefined : { status: 'conflict', current: record };
      };
      const writes = items.length - conflicts.length;
      if (writes === 0 || (mode === 'all' && conflicts.length > 0)) {
        return items.map((item) => conflictOf(item) ?? { status: 'not_written' });
      }

      const last = db
        .query<{ last: number }, [string, string, number]>(
          `INSERT INTO sequences (space, domain, last) VALUES (?, ?, ?)
           ON CONFLICT DO UPDATE SET last = last + excluded.last RETURNING last`,
        )
        .get(scope.space, scope.domain, writes)?.last as number;
      const write = db.query<
        null,
        [...Key, number, number, boolean, number, Uint8Array, number | null]
      >(
        `INSERT INTO records
         (space, domain, collection, id, rev, seq, deleted, envelope, body, received_day)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET rev = excluded.rev, seq = excluded.seq,
           deleted = excluded.deleted, envelope = excluded.envelope, body = excluded.body,
           received_day = excluded.received_day`,
      );
      let seq = last - writes;
      return withRoom(db, scope.space, room, () =>
        items.map((item, i) => {
          const conflict = conflictOf(item);
          if (conflict) return conflict;
          const { rev, deleted, envelope, body } = item;
          const receivedDay = deleted ? today : null;
          write.run(...(keys[i] as Key), rev, ++seq, deleted, envelope, decode(body), receivedDay);
          return { status: 'ok', seq };
        }),
      );
    })
    .immediate();
}
