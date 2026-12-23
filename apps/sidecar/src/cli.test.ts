// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLinkCode } from 'hestia-protocol';
import { command, openControl } from './cli.ts';
import { Store } from './store.ts';

const home = {
  server: 'https://h.example',
  id: Buffer.alloc(16, 7).toString('base64url'),
  name: 'diimitra',
  credential: 'synthetic',
};
const service = (name: string) => ({ id: name, name, address: 'http://127.0.0.1:1', classes: [] });

let folder: string;
let store: Store;
let control: ReturnType<typeof openControl>;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
  store = new Store(folder);
  store.update({ home, services: [service('Models'), service('Tools')] });
  control = openControl(folder, store, { state: 'online' });
});
afterEach(async () => {
  await control.stop(true);
  rmSync(folder, { recursive: true });
});

test('links an app with what was chosen', async () => {
  const { says, exit } = await command(folder, ['link', 'Notes', '--service', 'Tools']);
  expect(exit).toBe(0);
  const [link] = store.content.links;
  expect(link).toMatchObject({ name: 'Notes', services: ['Tools'] });
  const code = says.split('\n').find((line) => line.startsWith('hestia-link:')) ?? '';
  const read = readLinkCode(code);
  if (!read || read === 'enrolment_code') throw new Error('not a code');
  expect(Buffer.from(read.key).toString('base64url')).toBe(link?.key ?? '');
  expect(says).toContain('█');

  await command(folder, ['link', 'All', '--all']);
  expect(store.content.links[1]?.services).toEqual(['Models', 'Tools']);
});

test('says what there is if nothing was chosen', async () => {
  for (const more of [[], ['--service', 'Other']]) {
    const { says, exit } = await command(folder, ['link', 'Notes', ...more]);
    expect(exit).toBe(1);
    expect(says).toContain('--service "Models"');
  }
  expect(store.content.links).toEqual([]);
});

test('says how it stands', async () => {
  expect(await command(folder, ['status'])).toEqual({ says: 'Connected.', exit: 0 });
  expect(await command(folder, ['connect', 'x'])).toMatchObject({ exit: 1 });
  expect((await command(folder, ['connect', 'x'])).says).toContain('connected already');
});

test('explains itself', async () => {
  expect((await command(folder, ['help'])).exit).toBe(0);
  for (const args of [['nonsense'], ['link'], ['link', 'a', '--none'], ['connect']]) {
    expect((await command(folder, args)).exit).toBe(2);
  }
  await control.stop(true);
  expect((await command(folder, ['status'])).says).toContain('not running');
});

test('only its own user reaches it', () => {
  expect(statSync(join(folder, 'control.sock')).mode & 0o777).toBe(0o600);
});
