// SPDX-License-Identifier: Apache-2.0
import type { TokenStore } from 'hestia-client';
import { beforeEach, expect, test } from 'vitest';
import { FakeServer } from '../testing.ts';
import { keepDraft, readDraft } from './drafts.ts';

const entries = new Map<string, unknown>();
const storage: TokenStore = {
  get: async (key) => entries.get(key),
  set: async (key, value) => void entries.set(key, value),
  delete: async (key) => void entries.delete(key),
};
beforeEach(() => entries.clear());

test('a draft comes back, and is not readable where it lies', async () => {
  const hestia = await new FakeServer().device();
  await keepDraft(hestia, storage, 'half a sentence');
  const [kept] = entries.values();
  expect(new TextDecoder().decode(kept as Uint8Array)).not.toContain('half');
  expect(await readDraft(hestia, storage)).toBe('half a sentence');
});

test('an empty draft leaves nothing behind', async () => {
  const hestia = await new FakeServer().device();
  await keepDraft(hestia, storage, 'x');
  await keepDraft(hestia, storage, '');
  expect(entries.size).toBe(0);
  expect(await readDraft(hestia, storage)).toBe('');
});

test('one that no longer opens, such as from an earlier vault, is dropped', async () => {
  const hestia = await new FakeServer().device();
  entries.set('draft', await hestia.vault.seal('another name', 'x'));
  expect(await readDraft(hestia, storage)).toBe('');
  expect(entries.size).toBe(0);
});
