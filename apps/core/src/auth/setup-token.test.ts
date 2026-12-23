// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openControl } from '../db/control.ts';
import { checkSetupToken, issueSetupToken } from './setup-token.ts';

let dir: string;
let control: Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hestia-token-'));
  control = openControl(dir);
});
afterEach(() => {
  control.close();
  rmSync(dir, { recursive: true, force: true });
});

test('is 128 random bits, and only the newest one counts', () => {
  const first = issueSetupToken(control) ?? '';
  const second = issueSetupToken(control) ?? '';
  expect(first).toMatch(/^[\w-]{22}$/);
  expect(checkSetupToken(control, first)).toBe(false);
  expect(checkSetupToken(control, second)).toBe(true);
});

test('nothing matches where no token was issued', () =>
  expect(checkSetupToken(control, '')).toBe(false));

test('the setup token is stored only as a hash', () => {
  const token = issueSetupToken(control) ?? '';
  // With the write-ahead log, where a fresh write still is.
  const files = readdirSync(dir).map((file) => readFileSync(join(dir, file)));
  const all = Buffer.concat(files);
  const hash = new Bun.CryptoHasher('sha256').update(token).digest();
  expect(all.includes(hash)).toBe(true);
  expect(all.includes(token)).toBe(false);
  expect(all.includes(Buffer.from(token, 'base64url'))).toBe(false);
});

test('there is none once an account exists', () => {
  control.run("INSERT INTO organisations VALUES ('o', 'Synthetic', 'active', 0)");
  control.run(
    "INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at) VALUES ('u', 'o', 'chris', 'r', 'admin', 'active', 0)",
  );
  expect(issueSetupToken(control)).toBeNull();
});
