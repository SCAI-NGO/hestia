// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { createHmac, randomBytes } from 'node:crypto';
import type { Grant } from './tokens.ts';

/**
 * The key for access tokens, 256 random bits made at the first start. A shared secret and no key pair, since the one
 * who signs is the one who checks: docs/adr/0025.
 */
export const tokenKey = (control: Database) => secretOf(control, 'token_key');

/**
 * How the server calls a space towards an app: random to look at, the same for each device, and different for each app,
 * so that two apps cannot find out that they have the same person. Our own ID stays inside. docs/adr/0040.
 */
export function spaceNames(control: Database) {
  const key = secretOf(control, 'space_name_key');
  return ({ spaceId, domain }: Pick<Grant, 'spaceId' | 'domain'>): string =>
    createHmac('sha256', key)
      .update(JSON.stringify([spaceId, domain]))
      .digest()
      .subarray(0, 16)
      .toString('base64url');
}

function secretOf(control: Database, name: string): Uint8Array {
  const row = control
    .query<{ value: Uint8Array }, [string]>('SELECT value FROM settings WHERE key = ?')
    .get(name);
  if (row) return new Uint8Array(row.value);
  const key = new Uint8Array(randomBytes(32));
  // Fails if another process was quicker, and then this one must not start with a key of its own.
  control.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(name, key);
  return key;
}
