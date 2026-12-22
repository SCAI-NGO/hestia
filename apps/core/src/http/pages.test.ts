// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TestServer } from '../testing.ts';

let folder: string;
let server: TestServer;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'hestia-pages-'));
  const dist = join(folder, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><p>synthetic page');
  writeFileSync(join(dist, 'assets/index-abc_1-2.js'), 'synthetic()');
  writeFileSync(join(dist, 'assets/plex-abc.woff2'), 'synthetic');
  writeFileSync(join(folder, 'secret.txt'), 'secret');
  server = new TestServer({}, dist);
});
afterEach(() => {
  server.stop();
  rmSync(folder, { recursive: true, force: true });
});

test('every page is the same document, never kept, under the strict policy', async () => {
  for (const path of ['/', '/setup', '/sign-in?next=%2F', '/oauth/authorize?client_id=x']) {
    const response = await server.get(path);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('synthetic page');
    expect(response.headers.get('Content-Type')).toMatch(/^text\/html; charset=utf-8$/i);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  }
});

test('what a page loads is kept for long, with its type', async () => {
  const script = await server.get('/assets/index-abc_1-2.js');
  expect(await script.text()).toBe('synthetic()');
  expect(script.headers.get('Content-Type')).toContain('text/javascript');
  expect(script.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  const font = await server.get('/assets/plex-abc.woff2');
  expect(font.headers.get('Content-Type')).toBe('font/woff2');
});

test('a missing file is not found, and that is not kept', async () => {
  const response = await server.get('/assets/index-gone.js');
  expect(response.status).toBe(404);
  expect(response.headers.get('Cache-Control')).toBeNull();
});

test('no path leads out of the folder', async () => {
  for (const path of [
    '/assets/../../secret.txt',
    '/assets/..%2F..%2Fsecret.txt',
    '/assets/%2e%2e%2f%2e%2e%2fsecret.txt',
    '/assets/..%5C..%5Csecret.txt',
    '/assets/..%2F',
    '/assets/.hidden',
    '/assets/%00',
    '/assets/%2Fetc%2Fpasswd',
    '/assets/',
  ]) {
    const response = await server.get(path);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('secret');
  }
});

test('without the build a page says so, and the API works', async () => {
  rmSync(join(folder, 'dist'), { recursive: true });
  const page = await server.get('/setup');
  expect(page.status).toBe(503);
  expect(page.headers.get('Content-Type')).toContain('text/plain');
  expect(page.headers.get('Cache-Control')).toBe('no-store');
  expect(await page.text()).toBe('The pages have not been built. The API works without them.');
  expect((await server.get('/auth/state')).status).toBe(200);
});
