// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ErrorBody, envelopeLimits } from 'hestia-protocol';
import * as v from 'valibot';
import { appOrigin, signedIn, TestApp } from '../oauth/testing.ts';
import { TestServer } from '../testing.ts';

const body = (fill: number, length = 60) => Buffer.alloc(length, fill).toString('base64url');

let server: TestServer;
let token: string;
beforeEach(async () => {
  server = new TestServer();
  const cookie = await signedIn(server);
  token = (await (await TestApp.register(server)).connect(cookie)).access_token;
});
afterEach(() => server.stop());

async function call(method: string, label: string, content?: unknown) {
  const response = await server.request(`/api/v1/envelopes${label && `/${label}`}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Origin: appOrigin },
    ...(content !== undefined && { body: JSON.stringify(content) }),
  });
  const text = await response.text();
  return { status: response.status, answer: text ? JSON.parse(text) : null };
}
const put = (label: string, base: number, fill = 1, expiresAt?: number) =>
  call('PUT', label, { base, body: body(fill), ...(expiresAt && { expiresAt }) });
const labels = async () =>
  (await call('GET', '')).answer.envelopes.map(({ label }: { label: string }) => label);
async function refused(attempt: Promise<{ status: number; answer: unknown }>) {
  const { status, answer } = await attempt;
  return [status, v.parse(ErrorBody, answer).error.code];
}

test('keeps an envelope, gives it back, lists it without its content and deletes it', async () => {
  const { rev } = (await put('device.phone-1', 0)).answer;
  await put('account_key', 0, 2);
  expect((await call('GET', 'device.phone-1')).answer).toEqual({
    label: 'device.phone-1',
    rev,
    expiresAt: null,
    body: body(1),
  });
  expect((await call('GET', '')).answer.envelopes).toEqual([
    { label: 'account_key', rev: expect.any(Number), expiresAt: null },
    { label: 'device.phone-1', rev, expiresAt: null },
  ]);
  expect((await call('DELETE', 'account_key')).status).toBe(204);
  expect((await call('DELETE', 'account_key')).status).toBe(204);
  expect(await refused(call('GET', 'account_key'))).toEqual([404, 'not_found']);
});

test('two devices replacing one envelope: the second gets 409 with the current one', async () => {
  const { rev } = (await put('key', 0)).answer;
  expect((await put('key', rev, 2)).status).toBe(200);
  const second = await put('key', rev, 3);
  expect(second.status).toBe(409);
  expect(second.answer).toMatchObject({ status: 'conflict', current: { body: body(2) } });
  expect((await call('GET', 'key')).answer.body).toBe(body(2));
  // Nor can one be made anew that is there already, or replaced once it has gone.
  expect((await put('key', 0)).status).toBe(409);
  await call('DELETE', 'key');
  expect((await put('key', rev)).answer).toEqual({ status: 'conflict', current: null });
});

test('an envelope that was deleted and made again is another one', async () => {
  const { rev } = (await put('key', 0)).answer;
  await call('DELETE', 'key');
  await put('key', 0, 2);
  expect((await put('key', rev, 3)).status).toBe(409);
});

test('an expired envelope is gone from GET and from the list', async () => {
  const now = Math.floor(server.time / 1000);
  await put('setup', 0, 1, now + 60);
  server.time += 59_000;
  expect((await call('GET', 'setup')).answer.expiresAt).toBe(now + 60);
  server.time += 1000;
  expect(await refused(call('GET', 'setup'))).toEqual([404, 'not_found']);
  expect(await labels()).toEqual([]);
  expect((await put('setup', 0, 2)).status).toBe(200);
  expect(await refused(put('late', 0, 1, now))).toEqual([400, 'already_expired']);
});

test('the 101st is refused, an expired one makes room, and replacing always works', async () => {
  const now = Math.floor(server.time / 1000);
  const { rev } = (await put('n.0', 0)).answer;
  for (let n = 1; n < envelopeLimits.count - 1; n++) await put(`n.${n}`, 0);
  await put('short', 0, 1, now + 60);
  expect(await refused(put('more', 0))).toEqual([400, 'too_many_envelopes']);
  expect((await put('n.0', rev, 2)).status).toBe(200);
  server.time += 60_000;
  expect((await put('more', 0)).status).toBe(200);
});

test('64 KiB fit, one byte more does not', async () => {
  const most = envelopeLimits.bodyBytes;
  expect((await call('PUT', 'a', { base: 0, body: body(1, most) })).status).toBe(200);
  for (const length of [most + 1, most * 2]) {
    expect(await refused(call('PUT', 'b', { base: 0, body: body(1, length) }))).toEqual([
      413,
      'too_large',
    ]);
  }
});

test('what has the wrong form is refused', async () => {
  for (const label of ['A', 'a%20b', 'a%2Fb', 'x'.repeat(65)]) {
    expect(await refused(put(label, 0))).toEqual([400, 'bad_label']);
  }
  for (const wrong of [
    {},
    { base: -1, body: body(1) },
    { base: 0, body: 'not base64url!' },
    { base: 0, body: body(1), expiresAt: 'tomorrow' },
  ]) {
    expect(await refused(call('PUT', 'a', wrong))).toEqual([400, 'bad_request']);
  }
  expect(await refused(call('PUT', 'a', { base: 0, body: body(1), more: 1 }))).toEqual([
    400,
    'unknown_field',
  ]);
});
