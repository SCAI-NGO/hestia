// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
import { HestiaError, type TokenStore } from 'hestia-client';
import { beforeEach, expect, test } from 'vitest';
import { connect, openConnection } from './connect.ts';
import type { Hestia } from './planned.ts';

const entries = new Map<string, unknown>();
const storage: TokenStore = {
  get: async (key) => entries.get(key),
  set: async (key, value) => void entries.set(key, value),
  delete: async (key) => void entries.delete(key),
};
let answer: Awaited<ReturnType<Hestia['completeSignIn']>> | HestiaError;
let signedIn: boolean;
let left: string[];
/** Only what connecting uses. */
const create = (server: string) =>
  ({
    completeSignIn: async () => {
      if (answer instanceof HestiaError) throw answer;
      return answer;
    },
    signedIn: async () => signedIn,
    signIn: async () => void left.push(server),
    vault: { state: async () => 'locked' },
  }) as unknown as Hestia;

beforeEach(() => {
  entries.clear();
  sessionStorage.clear();
  answer = 'nothing-to-do';
  signedIn = false;
  left = [];
});

test('a first visit offers the server on this computer', async () => {
  const connection = await openConnection(create, storage);
  expect(connection).toMatchObject({ server: 'http://localhost:8080', signedIn: false });
  expect(connection.problem).toBeUndefined();
});

test('the address typed is kept once Hestia has let the app in', async () => {
  await connect(create, 'https://hestia.example');
  expect(left).toEqual(['https://hestia.example']);
  answer = 'signed-in';
  signedIn = true;
  const back = await openConnection(create, storage);
  expect(back).toMatchObject({ server: 'https://hestia.example', signedIn: true });
  answer = 'nothing-to-do';
  sessionStorage.clear();
  expect((await openConnection(create, storage)).server).toBe('https://hestia.example');
});

test('a no is told, and the address stays in the field without being kept', async () => {
  await connect(create, 'https://hestia.example');
  answer = 'declined';
  const back = await openConnection(create, storage);
  expect(back.server).toBe('https://hestia.example');
  expect(back.problem).toContain('declined');
  expect((await openConnection(create, storage)).server).toBe('http://localhost:8080');
});

test('a server that cannot be reached is told, and a reload tries again', async () => {
  await connect(create, 'https://hestia.example');
  answer = new HestiaError('unreachable', 'The server cannot be reached.');
  expect((await openConnection(create, storage)).problem).toContain('cannot be reached');
  answer = 'signed-in';
  signedIn = true;
  expect((await openConnection(create, storage)).server).toBe('https://hestia.example');
});
