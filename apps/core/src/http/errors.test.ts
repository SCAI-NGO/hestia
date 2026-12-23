// SPDX-License-Identifier: AGPL-3.0-only
import { expect, spyOn, test } from 'bun:test';
import { Hono } from 'hono';
import { ApiError, onError } from './errors.ts';

const app = new Hono();
app.onError(onError);
app.get('/known', () => {
  throw new ApiError(429, 'too_many_requests', 'Wait.', { 'Retry-After': '60' });
});
app.get('/unknown', () => {
  throw new Error('synthetic detail');
});

test('a known error says what it is', async () => {
  const response = await app.request('/known');
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('60');
  expect(await response.json()).toEqual({
    error: { code: 'too_many_requests', message: 'Wait.' },
  });
});

test('an unexpected error goes to the log, not to the client, and names no query', async () => {
  const log = spyOn(console, 'error').mockImplementation(() => {});
  const response = await app.request('/unknown?code=secret');
  const logged = JSON.stringify(log.mock.calls.map((call) => call.map(String)));
  log.mockRestore();
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('synthetic detail');
  expect(logged).toContain('synthetic detail');
  expect(logged).not.toContain('secret');
});
