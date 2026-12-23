// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import {
  answerBytes,
  type GetRequest,
  type StoredRecord,
  type WriteItem,
  type WriteResult,
} from 'hestia-protocol';
import { ApiError } from '../http/errors.ts';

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

const whereKey = 'WHERE space = ? AND domain = ? AND collection = ? AND id = ?';
const decode = (text: string) => Buffer.from(text, 'base64url');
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
        'These records are too large for one answer. Ask for fewer at a time.',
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
          body: Buffer.from(row.body.buffer, row.body.byteOffset, row.body.length).toString(
            'base64url',
          ),
        }
      );
    });
  })();
}

/**
 * Writes all items or, if one does not build on the current revision, none. The caller has checked that each `rev` is
 * above its `base` and that no record appears twice. `today` is the day since 1970, for the expiry of deletions.
 * Throws `answer_too_large` if the records in conflict do not fit into one answer; nothing is written then either.
 */
export function applyBatch(
  db: Database,
  scope: RecordScope,
  items: readonly WriteItem[],
  today: number,
): WriteResult[] {
  const keys = items.map((item) => keyOf(scope, item));
  // Immediate: nobody may write between our comparing the revisions and our writing.
  return db
    .transaction((): WriteResult[] => {
      const revision = db.query<{ rev: number }, Key>(`SELECT rev FROM records ${whereKey}`);
      const conflicts = items.filter(
        (item, i) => (revision.get(...(keys[i] as Key))?.rev ?? 0) !== item.base,
      );
      if (conflicts.length > 0) {
        const found = getRecords(db, scope, conflicts);
        const current = new Map(conflicts.map((item, i) => [item, found[i] ?? null]));
        return items.map((item) => {
          const record = current.get(item);
          return record === undefined
            ? { status: 'not_written' }
            : { status: 'conflict', current: record };
        });
      }

      const last = db
        .query<{ last: number }, [string, string, number]>(
          `INSERT INTO sequences (space, domain, last) VALUES (?, ?, ?)
           ON CONFLICT DO UPDATE SET last = last + excluded.last RETURNING last`,
        )
        .get(scope.space, scope.domain, items.length)?.last as number;
      const write = db.query<
        null,
        [...Key, number, number, boolean, number, Uint8Array, number | null]
      >(
        `REPLACE INTO records
         (space, domain, collection, id, rev, seq, deleted, envelope, body, received_day)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      return items.map(({ rev, deleted, envelope, body }, i) => {
        const seq = last - items.length + 1 + i;
        const receivedDay = deleted ? today : null;
        write.run(...(keys[i] as Key), rev, seq, deleted, envelope, decode(body), receivedDay);
        return { status: 'ok', seq };
      });
    })
    .immediate();
}
