// SPDX-License-Identifier: AGPL-3.0-only

// How much may still be stored: what a person is allowed, and what the disk has left. Reading and deleting never ask.
import type { Database } from 'bun:sqlite';
import { statfsSync } from 'node:fs';
import type { AppDeps } from '../app.ts';
import { ApiError, diskFull } from '../http/errors.ts';

export interface Room {
  /** In bytes. Null: as much as there is. */
  readonly limit: number | null;
  /** What the disk could take before its reserve is touched. Below 0 when it is touched already. */
  readonly free: () => number;
}

/** For tests of what lies underneath. */
export const endless: Room = { limit: null, free: () => Number.POSITIVE_INFINITY };

/** What the file system leaves to us, in bytes. */
export function freeBytes(dataDir: string): number {
  const { bavail, bsize } = statfsSync(dataDir);
  return bavail * bsize;
}

/** The room of one person at this moment. */
export function roomOf(
  { config, control }: Pick<AppDeps, 'config' | 'control'>,
  userId: string,
): Room {
  const own = control
    .query<{ bytes: number | null }, [string]>(
      'SELECT limit_bytes AS bytes FROM users WHERE id = ?',
    )
    .get(userId)?.bytes;
  const { dataDir, diskReserveBytes: reserve } = config;
  return {
    limit: own ?? config.spaceLimitBytes ?? null,
    free: () => (reserve === 0 ? Number.POSITIVE_INFINITY : freeBytes(dataDir) - reserve),
  };
}

/** What one person has stored, by app. */
export const usageOf = (db: Database, space: string) =>
  db
    .query<{ domain: string; bytes: number }, [string]>(
      'SELECT domain, bytes FROM usage WHERE space = ? AND bytes > 0 ORDER BY bytes DESC, domain',
    )
    .all(space);

export const bytesIn = (db: Database, space: string): number =>
  db
    .query<{ bytes: number }, [string]>(
      'SELECT coalesce(sum(bytes), 0) AS bytes FROM usage WHERE space = ?',
    )
    .get(space)?.bytes ?? 0;

/**
 * Runs `write` within the transaction of the caller, and takes it back by throwing if there is no room for what it has
 * added. Whatever makes the space smaller, or leaves it as it is, always goes through, also far beyond the limit.
 */
export function withRoom<T>(db: Database, space: string, room: Room, write: () => T): T {
  const before = bytesIn(db, space);
  const result = write();
  const after = bytesIn(db, space);
  if (after <= before) return result;
  if (room.limit !== null && after > room.limit) {
    throw new ApiError(
      507,
      'space_full',
      'There is no more room for you here. Delete something first.',
    );
  }
  if (after - before > room.free()) throw diskFull();
  return result;
}
