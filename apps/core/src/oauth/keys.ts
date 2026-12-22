// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { generateKeyPairSync } from 'node:crypto';
import type { JWK } from 'jose';
import { newId } from '../db/migrate.ts';

/**
 * The key that signs access tokens, made at the first start and kept as a JWK. ES256 rather than Ed25519, whose key
 * format broke with a Bun update in Chatsundere. Signing and checking go through `jose` and WebCrypto.
 */
export function signingKey(control: Database): JWK {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const fresh = { ...privateKey.export({ format: 'jwk' }), kid: newId(), alg: 'ES256', use: 'sig' };
  // Whichever process comes first decides; the others take its key.
  control
    .query("INSERT OR IGNORE INTO settings (key, value) VALUES ('signing_key', ?)")
    .run(Buffer.from(JSON.stringify(fresh)));
  const row = control
    .query<{ value: Uint8Array }, []>("SELECT value FROM settings WHERE key = 'signing_key'")
    .get();
  return JSON.parse(Buffer.from(row?.value ?? []).toString());
}

/** The part anyone may see. Picked by name, so that nothing private can slip through. */
export function publicKey({ kty, crv, x, y, kid, alg, use }: JWK): JWK {
  return { kty, crv, x, y, kid, alg, use } as JWK;
}
