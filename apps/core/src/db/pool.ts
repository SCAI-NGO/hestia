// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { openTenant } from './tenant.ts';

interface Entry {
  readonly db: Database;
  users: number;
}

/** What a synchronous callback may return: anything but a promise. */
type Settled<T> = T extends PromiseLike<unknown> ? never : T;

/** Opens organisations' databases on demand and keeps at most `limit` of the idle ones. */
export class TenantPool {
  // In order of last use, the longest unused first.
  readonly #open = new Map<string, Entry>();
  readonly #dataDir: string;
  readonly #limit: number;

  constructor(dataDir: string, limit = 50) {
    this.#dataDir = dataDir;
    this.#limit = limit;
  }

  get openCount(): number {
    return this.#open.size;
  }

  /**
   * Runs `run` on the organisation's database. `run` must be synchronous, since the database may be
   * closed once it has returned; it may call `use` again.
   */
  use<T>(orgId: string, run: (db: Database) => Settled<T>): T {
    // The ID becomes a folder name.
    if (!/^[\w-]{1,64}$/.test(orgId)) throw new Error('not an organisation ID');
    const entry = this.#open.get(orgId) ?? {
      db: openTenant(join(this.#dataDir, 'orgs', orgId)),
      users: 0,
    };
    this.#open.delete(orgId);
    this.#open.set(orgId, entry);
    entry.users++;
    try {
      const result = run(entry.db);
      if (result instanceof Promise) throw new Error('the callback must be synchronous');
      return result;
    } finally {
      entry.users--;
      this.#trim();
    }
  }

  close(): void {
    for (const { db } of this.#open.values()) db.close();
    this.#open.clear();
  }

  #trim(): void {
    for (const [orgId, { db, users }] of this.#open) {
      if (this.#open.size <= this.#limit) return;
      if (users > 0) continue;
      db.close();
      this.#open.delete(orgId);
    }
  }
}
