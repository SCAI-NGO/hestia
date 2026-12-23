// SPDX-License-Identifier: Apache-2.0
import { describe, expect, test } from 'bun:test';
import * as bindings from './bindings.js';
import { type Channel, loadNoise, maxPlain } from './index.ts';

const noise = await loadNoise();
const prologue = new TextEncoder().encode('hestia test');
const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

function pair(appKey: Uint8Array, homeKey = appKey, homePrologue = prologue): [Channel, Channel] {
  const app = noise.initiator(appKey, prologue);
  const home = noise.responder(homeKey, homePrologue);
  home.read(app.write());
  app.read(home.write());
  return [app.finish(), home.finish()];
}

test('both sides agree and talk in both directions', () => {
  const [app, home] = pair(random(32));
  for (let length = 0; length < 3; length++) {
    const plain = random(length * 1000);
    expect(home.open(app.seal(plain))).toEqual(plain);
    expect(app.open(home.seal(plain))).toEqual(plain);
  }
});

test('the largest message fits, one byte more does not', () => {
  const [app, home] = pair(random(32));
  const plain = random(16).toHex().repeat(3000).slice(0, maxPlain);
  const largest = new TextEncoder().encode(plain);
  expect(home.open(app.seal(largest))).toEqual(largest);
  expect(() => app.seal(new Uint8Array(maxPlain + 1))).toThrow();
});

describe('refuses', () => {
  test('another key, and another prologue', () => {
    expect(() => pair(random(32), random(32))).toThrow();
    const key = random(32);
    expect(() => pair(key, key, new TextEncoder().encode('other'))).toThrow();
  });

  test('a key of the wrong length', () => {
    expect(() => noise.initiator(random(31), prologue)).toThrow('32 bytes');
  });

  test('to become a channel before the handshake is over', () => {
    const app = noise.initiator(random(32), prologue);
    app.write();
    expect(() => app.finish()).toThrow();
  });

  test('a changed bit', () => {
    const [app, home] = pair(random(32));
    const sealed = app.seal(random(100));
    sealed[50] = (sealed[50] ?? 0) ^ 1;
    expect(() => home.open(sealed)).toThrow();
  });

  test('a repeated message', () => {
    const [app, home] = pair(random(32));
    const sealed = app.seal(random(100));
    home.open(sealed);
    expect(() => home.open(sealed)).toThrow();
  });

  test('a message out of order', () => {
    const [app, home] = pair(random(32));
    app.seal(random(100));
    expect(() => home.open(app.seal(random(100)))).toThrow();
  });

  test('its own message, sent back', () => {
    const [app] = pair(random(32));
    expect(() => app.open(app.seal(random(100)))).toThrow();
  });
});

test('nobody can choose the fresh keys in the module that ships', () => {
  expect(Object.keys(Object.getOwnPropertyDescriptors(bindings.Handshake))).not.toContain('fixed');
});
