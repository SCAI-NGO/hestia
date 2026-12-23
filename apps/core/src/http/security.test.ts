// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ErrorBody } from 'hestia-protocol';
import * as v from 'valibot';
import { TestServer } from '../testing.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());

test.each(['/healthz', '/nothing-here', '/auth/state'])('%s carries the headers', async (path) => {
  const { headers } = await server.get(path);
  expect(headers.get('Content-Security-Policy')).toBe(
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  expect(headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
});

test('a request from another origin cannot change anything', async () => {
  const foreign = ['https://evil.example', 'http://hestia.example', 'null', ''];
  for (const path of ['/auth/logout', '/auth/setup/start', '/oauth/approve']) {
    for (const Origin of foreign) {
      const response = await server.post(path, {}, { Origin });
      expect(response.status).toBe(403);
      expect(v.parse(ErrorBody, await response.json()).error.code).toBe('wrong_origin');
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  }
});

test('a change without any origin is refused too', async () => {
  const response = await server.postWithoutOrigin('/auth/logout');
  expect(response.status).toBe(403);
  expect(v.parse(ErrorBody, await response.json()).error.code).toBe('wrong_origin');
});

test('reading and the rest of OAuth do not need the origin', async () => {
  const Origin = 'https://app.example';
  expect((await server.get('/auth/state', { Origin })).status).toBe(200);
  expect((await server.post('/oauth/token', {}, { Origin })).status).toBe(400);
});

test('on https browsers are told to stay there, on http not', async () => {
  const name = 'Strict-Transport-Security';
  expect((await server.get('/healthz')).headers.get(name)).toBe('max-age=15552000');
  const home = new TestServer({ HESTIA_PUBLIC_URL: 'http://localhost:8080' });
  expect((await home.get('/healthz')).headers.has(name)).toBe(false);
  home.stop();
});
