// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  closeSync,
  linkSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Locked, Store } from './store.ts';

const password = 'synthetic correct horse';
const secrets = ['marker-credential', 'marker-key', 'marker-header', 'marker-address'];
const content = {
  home: {
    server: 'https://h.example',
    id: 'home',
    name: 'diimitra',
    credential: 'marker-credential',
  },
  services: [
    {
      id: 's',
      name: 'Ollama',
      address: 'http://marker-address:1',
      classes: ['llm::ollama'],
      header: { name: 'X-Key', value: 'marker-header' },
    },
  ],
  links: [{ id: 'l', name: 'Notes', key: 'marker-key', services: ['s'], targets: [] }],
};

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
});
afterEach(() => rmSync(folder, { recursive: true }));
const text = () => readFileSync(join(folder, 'sidecar.json'), 'utf8');

test('starts empty, and has everything again after a restart', () => {
  const store = new Store(folder);
  expect(store.content).toEqual({ home: null, services: [], links: [] });
  expect(store.hasPassword).toBe(false);
  store.update(content);
  expect(new Store(folder).content).toEqual(content);
});

test('is closed to other users of the machine', () => {
  new Store(folder).update(content);
  expect(statSync(folder).mode & 0o077).toBe(0);
  expect(statSync(join(folder, 'sidecar.json')).mode & 0o077).toBe(0);
});

test('tells of a change once it is kept', () => {
  const store = new Store(folder);
  const kept: boolean[] = [];
  const stop = store.onChange(() => kept.push(text().includes('marker-key')));
  store.update(content);
  stop();
  store.update({ links: [] });
  expect(kept).toEqual([true]);
});

test('knows its password, however a system writes the accent', async () => {
  const store = new Store(folder);
  await store.setPassword('sch\u00f6ne synthetische W\u00f6rter');
  const again = new Store(folder);
  expect(again.hasPassword).toBe(true);
  expect(again.locked).toBe(false);
  expect(await again.isPassword('scho\u0308ne\u00a0synthetische Wo\u0308rter')).toBe(true);
  expect(await again.isPassword('schone synthetische Worter')).toBe(false);
  expect(text()).not.toContain('synthetische');
});

test('with the password asked for after a restart, the file says nothing', async () => {
  const store = new Store(folder);
  store.update(content);
  await store.setPassword(password);
  expect(await store.askAfterRestart('another one', true)).toBe(false);
  expect(text()).toContain('marker-key');
  expect(await store.askAfterRestart(password, true)).toBe(true);
  for (const secret of [...secrets, 'diimitra', 'Ollama']) expect(text()).not.toContain(secret);

  const again = new Store(folder);
  expect(again.locked).toBe(true);
  expect(() => again.content).toThrow(Locked);
  expect(() => again.update({ links: [] })).toThrow(Locked);
  expect(await again.unlock('another one')).toBe(false);
  expect(again.locked).toBe(true);
  let heard = 0;
  again.onChange(() => heard++);
  expect(await again.unlock(password)).toBe(true);
  expect(again.content).toEqual(content);
  expect(heard).toBe(1);

  // Changes stay encrypted, also under a new password.
  again.update({
    links: [
      ...content.links,
      { id: 'm', name: 'N', key: 'marker-key-2', services: [], targets: [] },
    ],
  });
  await again.setPassword('synthetic other words');
  for (const secret of secrets) expect(text()).not.toContain(secret);
  const third = new Store(folder);
  expect(await third.unlock(password)).toBe(false);
  expect(await third.unlock('synthetic other words')).toBe(true);
  expect(third.content.links).toHaveLength(2);
  await third.askAfterRestart('synthetic other words', false);
  expect(new Store(folder).content.links).toHaveLength(2);
});

test('a changed file does not open', async () => {
  const store = new Store(folder);
  await store.setPassword(password);
  await store.askAfterRestart(password, true);
  const file = JSON.parse(text());
  file.sealed.content = `AAAA${file.sealed.content.slice(4)}`;
  writeFileSync(join(folder, 'sidecar.json'), JSON.stringify(file));
  const again = new Store(folder);
  expect(again.unlock(password)).rejects.toThrow();
  expect(again.locked).toBe(true);
});

test('what a crash while saving left behind does no harm', () => {
  new Store(folder).update(content);
  writeFileSync(join(folder, 'sidecar.json.new'), '{"version":1,"pass');
  const store = new Store(folder);
  expect(store.content).toEqual(content);
  store.update({ links: [] });
  expect(readdirSync(folder)).toEqual(['sidecar.json']);
});

test('the services of a configuration file count, and the links stay', () => {
  new Store(folder).update(content);
  const services = [{ id: 'f', name: 'Fixed', address: 'http://h:1', classes: [] }];
  const store = new Store(folder, services);
  expect(store.servicesAreFixed).toBe(true);
  expect(store.content).toEqual({ ...content, services });
  store.update({ services: [] });
  expect(store.content.services).toEqual(services);
});

test('what was kept before does not stay on the disk', () => {
  const store = new Store(folder);
  store.update(content);
  const before = openSync(join(folder, 'sidecar.json'), 'r');
  try {
    store.update({ links: [] });
    const left = readFileSync(before);
    expect(left.length).toBeGreaterThan(100);
    expect(left.every((byte) => byte === 0)).toBe(true);
  } finally {
    closeSync(before);
  }
  expect(new Store(folder).content).toEqual({ ...content, links: [] });
});

test('a copy that somebody has made by a second name stays whole', () => {
  const store = new Store(folder);
  store.update(content);
  const copy = join(folder, 'copy.json');
  linkSync(join(folder, 'sidecar.json'), copy);
  store.update({ links: [] });
  expect(readFileSync(copy, 'utf8')).toContain('marker-key');
});
