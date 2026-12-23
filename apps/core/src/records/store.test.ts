// SPDX-License-Identifier: AGPL-3.0-only

// Carries over Chatsundere's apps/sync-service/tests/store.test.ts (commit 0fab153). Where Hestia differs:
// - A base above 0 on an absent record inserted it. Here it is a conflict: base is 0 for a record the server does not
//   have (design, section 5.1).
// - A deletion won with a stale base, was final, and could be repeated for nothing. Here it is a write with a revision
//   of its own (ADR 0005), and its marker keeps a body.
// - Each item was judged alone. That is `mode: each` here; by default a batch is written whole or not at all.
// - A wrong collection for a known ID was an error. Here the collection is part of the key, so it is another record.
// - Dropped: known collections, the repair of providers and the delete rate; the server knows no collections.
// - `pullSince` is `readChanges`. Quotas come later. The size of a record is checked in routes.test.ts.
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WriteItem } from 'hestia-protocol';
import { openTenant } from '../db/tenant.ts';
import { ApiError } from '../http/errors.ts';
import { applyBatch, getRecords, readChanges } from './store.ts';

const scope = { space: 's1', domain: 'example.notes' };
const today = 24_532;
const bytes = (fill: number, length = 16) => Buffer.alloc(length, fill).toString('base64url');

/** A write of the record number `n`, new unless `changes` says otherwise. */
const item = (n: number, changes: Partial<WriteItem> = {}): WriteItem => ({
  collection: bytes(1),
  id: bytes(n),
  base: 0,
  rev: 1,
  deleted: false,
  envelope: 1,
  body: bytes(n, 100),
  ...changes,
});

let dir: string;
let db: Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hestia-records-'));
  db = openTenant(dir);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const write = (...items: WriteItem[]) => applyBatch(db, scope, items, today);
const read = (n: number, where = scope) => getRecords(db, where, [item(n)])[0];
const lastSeq = () => db.query<{ last: number }, []>('SELECT last FROM sequences').get()?.last ?? 0;
const receivedDay = () =>
  db.query<{ received_day: number | null }, []>('SELECT received_day FROM records').get()
    ?.received_day;

describe('one write', () => {
  test('a new record needs base 0', () => {
    expect(write(item(1, { base: 1, rev: 2 }))).toEqual([{ status: 'conflict', current: null }]);
    expect(read(1)).toBeNull();
    expect(write(item(1))).toEqual([{ status: 'ok', seq: 1 }]);
    const { base: _, ...sent } = item(1);
    expect(read(1)).toEqual({ ...sent, seq: 1 });
  });

  test('an update needs the current revision as its base, and may leave gaps', () => {
    write(item(1, { rev: 3 }));
    const next = item(1, { base: 3, rev: 6, body: bytes(9, 50), envelope: 2 });
    expect(write(next)).toEqual([{ status: 'ok', seq: 2 }]);
    expect(read(1)).toMatchObject({ rev: 6, seq: 2, body: bytes(9, 50), envelope: 2 });
    for (const base of [0, 3, 5, 7]) {
      expect(write(item(1, { base, rev: 8 }))[0]?.status).toBe('conflict');
    }
  });

  test('a conflict returns the current record', () => {
    write(item(1));
    const current = read(1) ?? null;
    expect(current).not.toBeNull();
    expect(write(item(1, { body: bytes(9) }))).toEqual([{ status: 'conflict', current }]);
    expect(read(1)).toEqual(current);
  });

  test('a write sent again after it succeeded is a conflict that shows the own write', () => {
    write(item(1));
    write(item(1, { base: 1, rev: 2, body: bytes(7) }));
    expect(write(item(1, { base: 1, rev: 2, body: bytes(7) }))).toMatchObject([
      { status: 'conflict', current: { rev: 2, body: bytes(7) } },
    ]);
  });

  test('numbers and bodies at their limits come back unchanged', () => {
    const max = Number.MAX_SAFE_INTEGER;
    write(item(1, { rev: max - 1, envelope: 65535, body: '' }));
    expect(read(1)).toMatchObject({ rev: max - 1, envelope: 65535, body: '' });
    const body = Buffer.alloc(2 * 1024 * 1024, 0xfb).toString('base64url');
    expect(write(item(1, { base: max - 1, rev: max, body }))[0]?.status).toBe('ok');
    expect(read(1)?.rev).toBe(max);
    expect(read(1)?.body === body).toBe(true);
  });

  test('the same ID in another collection is another record', () => {
    write(item(1));
    expect(write(item(1, { collection: bytes(2) }))).toEqual([{ status: 'ok', seq: 2 }]);
  });
});

describe('a deletion', () => {
  test('is a write: it needs base and rev, and keeps its marker', () => {
    write(item(1));
    expect(receivedDay()).toBeNull();
    const deletion = item(1, { base: 1, rev: 2, deleted: true, body: bytes(8) });
    expect(write({ ...deletion, base: 0 })[0]?.status).toBe('conflict');
    expect(write(deletion)).toEqual([{ status: 'ok', seq: 2 }]);
    expect(read(1)).toMatchObject({ rev: 2, seq: 2, deleted: true, body: bytes(8) });
    expect(receivedDay()).toBe(today);
  });

  test('of a record the server never had is kept too', () => {
    expect(write(item(1, { deleted: true }))[0]?.status).toBe('ok');
    expect(read(1)?.deleted).toBe(true);
  });

  test('can be written over, on top of its marker', () => {
    write(item(1, { deleted: true }));
    expect(write(item(1))).toMatchObject([{ status: 'conflict', current: { deleted: true } }]);
    expect(write(item(1, { base: 1, rev: 2 }))[0]?.status).toBe('ok');
    expect(read(1)?.deleted).toBe(false);
    expect(receivedDay()).toBeNull();
  });
});

describe('a batch', () => {
  test('with one conflict writes nothing', () => {
    write(item(2));
    const current = read(2) ?? null;
    expect(write(item(1), item(2), item(3))).toEqual([
      { status: 'not_written' },
      { status: 'conflict', current },
      { status: 'not_written' },
    ]);
    expect(read(1)).toBeNull();
    expect(read(3)).toBeNull();
    expect(lastSeq()).toBe(1);
  });

  test('names every conflict, each with its own record', () => {
    write(item(2), item(3));
    expect(write(item(2), item(1), item(4, { base: 5, rev: 6 }), item(3))).toMatchObject([
      { status: 'conflict', current: { id: bytes(2) } },
      { status: 'not_written' },
      { status: 'conflict', current: null },
      { status: 'conflict', current: { id: bytes(3) } },
    ]);
  });

  test('that fails half way leaves nothing behind', () => {
    db.run(`CREATE TRIGGER fail BEFORE INSERT ON records WHEN NEW.seq = 2
      BEGIN SELECT RAISE(ABORT, 'synthetic'); END`);
    expect(() => write(item(1), item(2))).toThrow('synthetic');
    expect(read(1)).toBeNull();
    expect(lastSeq()).toBe(0);
  });

  test('seq has no gaps within a space and domain, and starts at 1 in each', () => {
    const seqs = (where: typeof scope, ...items: WriteItem[]) =>
      applyBatch(db, where, items, today).map((r) => (r.status === 'ok' ? r.seq : r.status));
    expect(seqs(scope, item(1), item(2), item(3))).toEqual([1, 2, 3]);
    expect(seqs(scope, item(4), item(1))).toEqual(['not_written', 'conflict']);
    expect(seqs(scope, item(1, { base: 1, rev: 2 }), item(4))).toEqual([4, 5]);
    expect(seqs({ ...scope, domain: 'example.other' }, item(1), item(2))).toEqual([1, 2]);
    expect(seqs({ ...scope, space: 's2' }, item(1))).toEqual([1]);
    expect(seqs(scope, item(5))).toEqual([6]);
  });
});

describe('reading', () => {
  test('gives the records in the order asked, also twice, and null for the missing', () => {
    write(item(1), item(2));
    const found = getRecords(db, scope, [item(2), item(3), item(1), item(2)]);
    expect(found.map((r) => r?.id ?? null)).toEqual([bytes(2), null, bytes(1), bytes(2)]);
  });

  test('sees neither another space nor another domain', () => {
    write(item(1));
    expect(read(1, { ...scope, space: 's2' })).toBeNull();
    expect(read(1, { ...scope, domain: 'example.other' })).toBeNull();
  });
});

describe('an answer holds at most 16 MiB of bodies', () => {
  const big = Buffer.alloc(2 * 1024 * 1024, 5).toString('base64url');
  const tooLarge = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 413, code: 'answer_too_large' });
      return;
    }
    throw new Error('nothing was refused');
  };

  test('when reading, where a record asked for twice counts twice', () => {
    write(item(1, { body: big }), item(2, { body: bytes(0, 1) }));
    const eight = Array.from({ length: 8 }, () => item(1));
    expect(getRecords(db, scope, eight)).toHaveLength(8);
    tooLarge(() => getRecords(db, scope, [...eight, item(2)]));
  });

  test('when writing: a conflict that would not fit writes nothing either', () => {
    const nine = Array.from({ length: 9 }, (_, i) => item(i + 1));
    for (const each of nine) write({ ...each, body: big });
    tooLarge(() => write(item(20), ...nine));
    expect(read(20)).toBeNull();
    expect(write(item(20), ...nine.slice(1)).map((r) => r.status)).toEqual([
      'not_written',
      ...Array(8).fill('conflict'),
    ]);
  });
});

describe('mode each', () => {
  const each = (...items: WriteItem[]) => applyBatch(db, scope, items, today, 'each');

  test('writes what fits and reports the rest', () => {
    write(item(2));
    expect(each(item(1), item(2, { body: bytes(9) }), item(3))).toMatchObject([
      { status: 'ok', seq: 2 },
      { status: 'conflict', current: { id: bytes(2), body: bytes(2, 100) } },
      { status: 'ok', seq: 3 },
    ]);
    expect(read(1)).not.toBeNull();
    expect(read(3)).not.toBeNull();
    expect(lastSeq()).toBe(3);
  });

  test('with nothing but conflicts uses up no sequence number', () => {
    write(item(1));
    expect(each(item(1))[0]?.status).toBe('conflict');
    expect(lastSeq()).toBe(1);
  });

  test('writes nothing if its conflicts do not fit into one answer', () => {
    const body = Buffer.alloc(2 * 1024 * 1024, 5).toString('base64url');
    const nine = Array.from({ length: 9 }, (_, i) => item(i + 1));
    for (const large of nine) write({ ...large, body });
    expect(() => each(item(20), ...nine)).toThrow(ApiError);
    expect(read(20)).toBeNull();
  });
});

describe('the change feed', () => {
  const changes = (since = 0, bodies = true, where = scope) =>
    readChanges(db, where, since, bodies);
  const ids = (page: { records: readonly { id: string }[] }) => page.records.map(({ id }) => id);
  /** IDs beyond 255, which `bytes` cannot make. */
  const wide = (n: number) => {
    const id = Buffer.alloc(16);
    id.writeUInt32BE(n);
    return id.toString('base64url');
  };
  const fill = (count: number) => {
    for (let n = 0; n < count; n += 100) {
      const size = Math.min(100, count - n);
      write(...Array.from({ length: size }, (_, i) => item(1, { id: wide(n + i), body: '' })));
    }
  };

  test('gives each record once, in its latest state, in the order of seq', () => {
    write(item(1), item(2));
    write(item(1, { base: 1, rev: 2, body: bytes(9) }));
    const { base: _, ...second } = item(2);
    const { base: __, ...first } = item(1, { rev: 2, body: bytes(9) });
    expect(changes()).toEqual({
      records: [
        { ...second, seq: 2 },
        { ...first, seq: 3 },
      ],
      next: 3,
      more: false,
      oldest: 0,
    });
    expect(ids(changes(2))).toEqual([bytes(1)]);
  });

  test('with nothing new stays where it is', () => {
    expect(changes()).toEqual({ records: [], next: 0, more: false, oldest: 0 });
    write(item(1));
    expect(changes(1)).toMatchObject({ records: [], next: 1, more: false });
    // After a restore a device may be ahead of the server. The epoch tells it so.
    expect(changes(7)).toMatchObject({ records: [], next: 7, more: false });
  });

  test('a page ends after 200 records, or 1,000 without bodies', () => {
    fill(1001);
    const page = changes();
    expect(page.records).toHaveLength(200);
    expect(page).toMatchObject({ next: 200, more: true });
    expect(changes(801)).toMatchObject({ next: 1001, more: false });
    const heads = changes(0, false);
    expect(heads.records).toHaveLength(1000);
    expect(heads).toMatchObject({ next: 1000, more: true });
    expect(changes(1, false)).toMatchObject({ next: 1001, more: false });
  });

  test('a page ends before 8 MiB of bodies are exceeded', () => {
    const body = Buffer.alloc(2 * 1024 * 1024, 5).toString('base64url');
    for (const n of [1, 2, 3, 4, 5]) write(item(n, { body }));
    expect(ids(changes())).toEqual([1, 2, 3, 4].map((n) => bytes(n)));
    expect(changes()).toMatchObject({ next: 4, more: true });
    expect(changes(4)).toMatchObject({ next: 5, more: false });
    expect(changes(0, false).records).toHaveLength(5);
  });

  test('a record written while a device is paging still arrives', () => {
    fill(250);
    const first = changes();
    write(item(1, { id: wide(3), base: 1, rev: 2, body: bytes(9) }));
    // Not read yet: it moves behind where the device is, and is not given twice.
    write(item(1, { id: wide(240), base: 1, rev: 2, body: bytes(9) }));
    const second = changes(first.next);
    expect(second.more).toBe(false);
    expect(ids(second).slice(-2)).toEqual([wide(3), wide(240)]);
    expect(new Set(ids(second)).size).toBe(second.records.length);
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(250);
  });

  test('has deletions in it, and leaves out bodies when asked to', () => {
    write(item(1));
    write(item(1, { base: 1, rev: 2, deleted: true, body: bytes(8) }));
    expect(changes().records).toMatchObject([{ deleted: true, body: bytes(8) }]);
    expect(changes(0, false).records).toEqual([
      { collection: bytes(1), id: bytes(1), rev: 2, seq: 2, deleted: true },
    ]);
  });

  test('sees neither another space nor another domain', () => {
    write(item(1));
    expect(changes(0, true, { ...scope, space: 's2' }).records).toEqual([]);
    expect(changes(0, true, { ...scope, domain: 'example.other' }).records).toEqual([]);
  });
});
