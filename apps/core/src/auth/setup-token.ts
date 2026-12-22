// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { createHash, timingSafeEqual } from 'node:crypto';
import { newId } from '../db/migrate.ts';

const sha256 = (text: string) => createHash('sha256').update(text).digest();

export function hasAccount(control: Database): boolean {
  return control.query('SELECT 1 FROM users LIMIT 1').get() !== null;
}

/**
 * Makes the token that proves access to the server's log, and with it the right to create the account. It replaces
 * the one before. Null once an account exists.
 */
export function issueSetupToken(control: Database): string | null {
  if (hasAccount(control)) return null;
  const token = newId();
  control
    .query("INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_token', ?)")
    .run(sha256(token));
  return token;
}

export function checkSetupToken(control: Database, token: string): boolean {
  const row = control
    .query<{ value: Uint8Array }, []>("SELECT value FROM settings WHERE key = 'setup_token'")
    .get();
  return row !== null && timingSafeEqual(row.value, sha256(token));
}
