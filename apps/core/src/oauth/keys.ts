// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';

/**
 * The key for access tokens, 256 random bits made at the first start. A shared secret and no key pair, since the one
 * who signs is the one who checks: docs/adr/0025.
 */
export function tokenKey(control: Database): Uint8Array {
  const row = control
    .query<{ value: Uint8Array }, []>("SELECT value FROM settings WHERE key = 'token_key'")
    .get();
  if (row) return new Uint8Array(row.value);
  const key = new Uint8Array(randomBytes(32));
  // Fails if another process was quicker, and then this one must not start with a key of its own.
  control.query("INSERT INTO settings (key, value) VALUES ('token_key', ?)").run(key);
  return key;
}
