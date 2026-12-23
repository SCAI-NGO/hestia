// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createApp } from '../app.ts';
import { TestServer } from '../testing.ts';
import { Metrics } from './metrics.ts';

let server: TestServer;
let metrics: Metrics;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  server = new TestServer();
  const { config, control, tenants, signals, blobs } = server;
  metrics = new Metrics({ config, tenants, signals });
  app = createApp({ config, control, tenants, signals, blobs, metrics });
});
afterEach(() => server.stop());

const lines = () => metrics.text().split('\n');
const line = (start: string) => lines().find((text) => text.startsWith(start));

test('counts answers by method, route and status, and how long they took', async () => {
  await app.request('/healthz');
  await app.request('/healthz');
  const labels = 'method="GET",route="/healthz",status="200"';
  const name = 'hestia_http_request_duration_seconds';
  expect(line(`${name}_count{${labels}}`)).toEndWith(' 2');
  expect(line(`${name}_bucket{${labels},le="+Inf"}`)).toEndWith(' 2');
  expect(Number(line(`${name}_sum{${labels}}`)?.split(' ')[1])).toBeGreaterThan(0);
});

test('puts a duration into its bucket and all larger ones', () => {
  metrics.observe({ method: 'GET', route: '/x', status: 200 }, 0.003);
  const bucket = (le: string) =>
    line(
      `hestia_http_request_duration_seconds_bucket{method="GET",route="/x",status="200",le="${le}"}`,
    );
  expect(bucket('0.0025')).toEndWith(' 0');
  expect(bucket('0.005')).toEndWith(' 1');
  expect(bucket('10')).toEndWith(' 1');
});

test('names the route, never the address that was asked for', async () => {
  await app.request('/api/v1/envelopes/planted-label?since=planted-query');
  await app.request('/planted-path', { method: 'POST' });
  await app.request('/planted-path', { method: 'PLANTED' });
  await app.request('/assets/planted-name.js');
  const text = metrics.text();
  expect(text.toLowerCase()).not.toContain('planted');
  expect(text).toContain('route="/api/v1/envelopes/:label",status="401"');
  expect(text).toContain('method="other",route="unmatched",status="404"');
});

test('says nothing about who uses the server', async () => {
  await server.setUp('planted-user');
  const { userId, orgId } = server.control
    .query<{ userId: string; orgId: string }, []>('SELECT id AS userId, org_id AS orgId FROM users')
    .get() ?? { userId: '', orgId: '' };
  const text = metrics.text();
  for (const secret of ['planted-user', userId, orgId]) expect(text).not.toContain(secret);
  expect(line('hestia_open_databases')).toBe('hestia_open_databases 1');
  expect(line('hestia_event_streams')).toBe('hestia_event_streams 0');
});

test('is in the form Prometheus reads', async () => {
  await app.request('/healthz');
  const text = metrics.text();
  expect(text).toEndWith('\n');
  const sample = /^[a-z_]+(\{([a-z]+="[^"\\\n]*",?)+\})? -?\d+(\.\d+)?(e[+-]\d+)?$/;
  for (const row of text.trimEnd().split('\n')) {
    if (!row.startsWith('# ')) expect(row).toMatch(sample);
  }
  const typed = lines().filter((row) => row.startsWith('# TYPE'));
  expect(new Set(typed).size).toBe(typed.length);
});

test('the listener answers /metrics alone, and the public address does not', async () => {
  const answer = metrics.answer(new Request('http://127.0.0.1:9464/metrics'));
  expect(answer.status).toBe(200);
  expect(answer.headers.get('Content-Type')).toBe('text/plain; version=0.0.4; charset=utf-8');
  expect(await answer.text()).toContain('hestia_build_info{version="');
  expect(metrics.answer(new Request('http://127.0.0.1:9464/')).status).toBe(404);
  const post = new Request('http://127.0.0.1:9464/metrics', { method: 'POST' });
  expect(metrics.answer(post).status).toBe(404);
  expect((await app.request('/metrics')).status).toBe(404);
});
