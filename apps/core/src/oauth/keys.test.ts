// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createLocalJWKSet, type JSONWebKeySet, jwtVerify } from 'jose';
import { TestServer } from '../testing.ts';
import { signingKey } from './keys.ts';
import { signedIn, TestApp } from './testing.ts';

let server: TestServer;
beforeEach(() => {
  server = new TestServer();
});
afterEach(() => server.stop());

const jwks = async () => (await (await server.get('/oauth/jwks')).json()) as JSONWebKeySet;

test('the signing key survives a restart', async () => {
  const before = await jwks();
  server.restart();
  expect(await jwks()).toEqual(before);
});

test('a stored key is only read', () => {
  const stored = signingKey(server.control);
  server.control.run('PRAGMA query_only = ON');
  expect(signingKey(server.control)).toEqual(stored);
});

test('each server has a key of its own', async () => {
  const other = new TestServer();
  expect(await (await other.get('/oauth/jwks')).json()).not.toEqual(await jwks());
  other.stop();
});

test('the public key is ES256, without its private part, and checks our tokens', async () => {
  const keys = await jwks();
  expect(keys).toEqual({
    keys: [
      {
        kty: 'EC',
        crv: 'P-256',
        x: expect.any(String),
        y: expect.any(String),
        kid: expect.any(String),
        alg: 'ES256',
        use: 'sig',
      },
    ],
  });
  const app = await TestApp.register(server);
  const { access_token } = await app.connect(await signedIn(server));
  const { protectedHeader } = await jwtVerify(access_token, createLocalJWKSet(keys), {
    currentDate: new Date(server.time),
  });
  expect(protectedHeader).toEqual({ alg: 'ES256', kid: keys.keys[0]?.kid ?? '' });
});
