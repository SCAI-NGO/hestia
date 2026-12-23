// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { securityNotes } from './notes.ts';
import { type Content, Store } from './store.ts';

const password = 'synthetic correct horse';
const strict = { plainHttp: false, inContainer: false };
const home = { server: 'https://h.example', id: 'h', name: 'diimitra', credential: 'synthetic' };
const at = (address: string): Content['services'] => [
  { id: 's', name: 'Models', address, classes: [] },
];

let folder: string;
let store: Store;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
  store = new Store(folder);
});
afterEach(() => rmSync(folder, { recursive: true }));

const found = (options = strict) =>
  securityNotes(store, options).map(({ id, degree }) => `${degree} ${id}`);

test('finds nothing where everything is closed', async () => {
  await store.setPassword(password);
  await store.askAfterRestart(password, true);
  store.update({ home, services: at('https://nas.example') });
  expect(found()).toEqual([]);
});

test('the pages without HTTPS in the network', () => {
  expect(found({ ...strict, plainHttp: true })).toEqual(['red plain_http']);
  expect(found()).toEqual([]);
});

test('an app that may call every address', async () => {
  await store.setPassword(password);
  await store.askAfterRestart(password, true);
  const link = { id: 'l', name: 'Notes', key: 'k', services: [] };
  const target = { origin: 'https://api.example.com', approved: true };
  store.update({ links: [{ ...link, targets: [target] }] });
  expect(found()).toEqual([]);
  store.update({ links: [{ ...link, targets: [target, { origin: '*', approved: true }] }] });
  expect(found()).toEqual(['red proxy_any']);
  expect(securityNotes(store, strict)[0]?.what).toContain('Notes');
});

test('keys that are readable on the disk, once there are any', async () => {
  await store.setPassword(password);
  expect(found()).toEqual([]);
  store.update({ home });
  expect(found()).toEqual(['amber keys_readable']);
  await store.askAfterRestart(password, true);
  expect(found()).toEqual([]);
});

test.each(['http://192.168.1.5:11434', 'http://nas.local', 'http://nas', 'http://[fd00::5]:1'])(
  'a service at %s, without HTTPS',
  (address) => {
    store.update({ services: at(address) });
    expect(found()).toEqual(['amber plain_service']);
    expect(securityNotes(store, strict)[0]?.what).toContain('Models');
    store.update({ services: at(address.replace('http:', 'https:')) });
    expect(found()).toEqual([]);
  },
);

test.each([
  'http://localhost:11434',
  'http://127.0.0.1:11434',
  'http://127.1.2.3',
  'http://[::1]:11434',
  'http://169.254.1.2:11434',
  'http://host.docker.internal:11434',
  'http://host.containers.internal:11434',
])('a service at %s is on this computer', (address) => {
  store.update({ services: at(address) });
  expect(found()).toEqual([]);
});

test('a short name is a neighbour in a container, and another computer elsewhere', () => {
  store.update({ services: at('http://ollama:11434') });
  expect(found({ ...strict, inContainer: true })).toEqual([]);
  expect(found()).toEqual(['amber plain_service']);
});

test('every note says what to do, and red comes first', () => {
  store.update({ home, services: at('http://nas.local') });
  const notes = securityNotes(store, { ...strict, plainHttp: true });
  expect(notes.map(({ degree }) => degree)).toEqual(['red', 'amber', 'amber']);
  for (const { what, why, steps } of notes) {
    expect(what).not.toBe('');
    expect(why).not.toBe('');
    expect(steps.length).toBeGreaterThan(0);
  }
});
