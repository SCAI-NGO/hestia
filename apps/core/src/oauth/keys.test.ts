// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { TestServer } from '../testing.ts';
import { tokenKey } from './keys.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());

test('the key has 256 bits, survives a restart and is only read then', () => {
  const key = tokenKey(server.control);
  expect(key).toHaveLength(32);
  server.restart();
  server.control.run('PRAGMA query_only = ON');
  expect(tokenKey(server.control)).toEqual(key);
});

test('each server has a key of its own', () => {
  const other = new TestServer();
  expect(tokenKey(other.control)).not.toEqual(tokenKey(server.control));
  other.stop();
});

test('nobody can ask for it', async () => {
  expect((await server.get('/oauth/jwks')).status).toBe(404);
});
