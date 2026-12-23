// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { generateKeyPairSync } from 'node:crypto';
import type { JWK } from 'jose';
import { newId } from '../db/migrate.ts';

/** One object each for as long as the server runs: `jose` keeps what it has imported by the object. */
export interface SigningKey {
  readonly privateKey: JWK;
  readonly publicKey: JWK;
}

/**
 * The key that signs access tokens, made at the first start and kept as a JWK. ES256 rather than Ed25519, whose key
 * format broke with a Bun update in Chatsundere. Signing and checking go through `jose` and WebCrypto.
 */
export function signingKey(control: Database): SigningKey {
  const privateKey = storedKey(control) ?? newKey(control);
  // Picked by name, so that nothing private can slip through.
  const { kty, crv, x, y, kid, alg, use } = privateKey;
  return { privateKey, publicKey: { kty, crv, x, y, kid, alg, use } as JWK };
}

function storedKey(control: Database): JWK | null {
  const row = control
    .query<{ value: Uint8Array }, []>("SELECT value FROM settings WHERE key = 'signing_key'")
    .get();
  return row && JSON.parse(Buffer.from(row.value).toString());
}

function newKey(control: Database): JWK {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...privateKey.export({ format: 'jwk' }), kid: newId(), alg: 'ES256', use: 'sig' };
  // Fails if another process was quicker, and then this one must not start with a key of its own.
  control
    .query("INSERT INTO settings (key, value) VALUES ('signing_key', ?)")
    .run(Buffer.from(JSON.stringify(jwk)));
  return jwk as JWK;
}
