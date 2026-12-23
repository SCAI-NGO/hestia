// SPDX-License-Identifier: Apache-2.0
import { expect, test } from 'vitest';
import { Activity } from './activity.ts';

const url = 'https://hestia.example/api/v1/records/batch?x=1';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const settled = () => new Promise((resolve) => setTimeout(resolve));

test('notes a request with its body, answer, status and time', async () => {
  const activity = new Activity(async () => json({ results: [] }, 409));
  const answer = await activity.fetch(url, { method: 'POST', body: '{"items":[]}' });
  expect(await answer.json()).toEqual({ results: [] });
  await settled();
  expect(activity.entries()).toMatchObject([
    {
      method: 'POST',
      path: '/api/v1/records/batch?x=1',
      status: 409,
      sent: { bytes: 12, text: '{"items":[]}' },
      received: { bytes: 14, text: '{"results":[]}' },
    },
  ]);
  expect(activity.entries()[0]?.ms).toBeGreaterThanOrEqual(0);
});

test('never keeps what belongs to signing in, nor any header', async () => {
  const activity = new Activity(async () => json({ access_token: 'secret-token' }));
  await activity.fetch('https://hestia.example/oauth/token?code=secret-code', {
    method: 'POST',
    body: new URLSearchParams({ refresh_token: 'secret-refresh' }),
    headers: { Authorization: 'Bearer secret-bearer' },
  });
  await settled();
  expect(activity.entries()).toHaveLength(1);
  expect(JSON.stringify(activity.entries())).not.toContain('secret');
});

test('gives the live signal through without waiting for its end', async () => {
  const endless = new Response(new ReadableStream(), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
  const activity = new Activity(async () => endless);
  await activity.fetch('https://hestia.example/api/v1/events', { method: 'GET' });
  expect(activity.entries()).toMatchObject([{ path: '/api/v1/events', status: 200 }]);
  expect(endless.bodyUsed).toBe(false);
});

test('keeps the size of a file, not the file', async () => {
  const activity = new Activity(async () => json({ received: 5 }));
  await activity.fetch('https://hestia.example/api/v1/blobs/a', {
    method: 'PATCH',
    body: new Uint8Array(5),
  });
  expect(activity.entries()[0]?.sent).toEqual({ bytes: 5 });
});

test('a request without an answer says so, and fails as before', async () => {
  const activity = new Activity(async () => {
    throw new TypeError('Failed to fetch');
  });
  await expect(activity.fetch(url, { method: 'GET' })).rejects.toThrow('Failed to fetch');
  expect(activity.entries()).toMatchObject([{ failed: true }]);
});

test('cuts long bodies, keeps the last 200 requests, newest first, and tells who listens', async () => {
  const activity = new Activity(async () => json('ok'));
  let told = 0;
  const stop = activity.subscribe(() => told++);
  for (let i = 0; i < 201; i++) {
    await activity.fetch(`https://hestia.example/api/v1/${i}`, {
      method: 'POST',
      body: 'x'.repeat(5000),
    });
  }
  await settled();
  expect(activity.entries()).toHaveLength(200);
  expect(activity.entries()[0]?.path).toBe('/api/v1/200');
  expect(activity.entries()[0]?.sent).toEqual({ bytes: 5000, text: `${'x'.repeat(2000)}…` });
  expect(told).toBeGreaterThan(200);
  stop();
  const before = told;
  activity.clear();
  expect(activity.entries()).toEqual([]);
  expect(told).toBe(before);
});
