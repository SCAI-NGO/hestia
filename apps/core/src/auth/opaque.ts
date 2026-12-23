// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { createHmac, randomBytes } from 'node:crypto';
import { client, ready, server } from '@serenity-kit/opaque';
import { newId } from '../db/migrate.ts';
import { ApiError } from '../http/errors.ts';
import { hasAccount } from './setup-token.ts';

// Here, so that nobody who imports this module can use the library before its WebAssembly is there.
await ready;

/** What the server's side of OPAQUE keeps for as long as there are accounts. */
export interface OpaqueKeys {
  readonly serverSetup: string;
  readonly decoyKey: Uint8Array;
}

/**
 * Reads the keys, and makes them on the first start. Every password is bound to the setup, so one that went missing
 * is never replaced while there are accounts: that would turn a restore into passwords that are all wrong.
 */
export function opaqueKeys(control: Database): OpaqueKeys {
  const read = (key: string, make: () => Uint8Array): Uint8Array => {
    const row = control
      .query<{ value: Uint8Array }, [string]>('SELECT value FROM settings WHERE key = ?')
      .get(key);
    if (row) return row.value;
    if (hasAccount(control)) {
      throw new Error(`the OPAQUE keys are incomplete (${key}): restore the control database`);
    }
    const value = make();
    control.query('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, value);
    return value;
  };
  return control
    .transaction(() => ({
      serverSetup: Buffer.from(
        read('opaque_setup', () => Buffer.from(server.createSetup())),
      ).toString(),
      decoyKey: read('decoy_key', () => randomBytes(32)),
    }))
    .immediate();
}

/** The identity an unknown username answers with: the same each time, as a real one would be. */
export function decoyIdentity(keys: OpaqueKeys, username: string): string {
  return createHmac('sha256', keys.decoyKey).update(username).digest('base64url');
}

/** Runs an OPAQUE step on what a client sent; null if the library refuses it. */
export function attempt<T>(step: () => T): T | null {
  try {
    return step();
  } catch {
    return null;
  }
}

/** Whether a sign-in could start from `registrationRecord`: only the library can read it. */
export function isUsableRecord(keys: OpaqueKeys, registrationRecord: string): boolean {
  const { startLoginRequest } = client.startLogin({ password: '' });
  const { serverSetup } = keys;
  const started = attempt(() =>
    server.startLogin({ serverSetup, userIdentifier: '', registrationRecord, startLoginRequest }),
  );
  return started !== null;
}

export const flowGone = () => new ApiError(410, 'flow_gone', 'This took too long. Start again.');
export const badMessage = () =>
  new ApiError(400, 'bad_request', 'The request does not have the expected form.');

const flowMilliseconds = 60_000;

/** What the server remembers between the start and the finish of a dialogue: in memory, for a minute, for one use. */
export class Flows<T> {
  // In order of their end, the first to end first. Over the limit the oldest go. One client can't bring that about:
  // at ten starts a minute (routes.ts) and a minute each, it has some twenty open at most.
  readonly #open = new Map<string, { readonly value: T; readonly endsAt: number }>();
  readonly #now: () => number;
  readonly #limit: number;

  constructor(now: () => number, limit = 10_000) {
    this.#now = now;
    this.#limit = limit;
  }

  get size(): number {
    return this.#open.size;
  }

  add(value: T): string {
    const id = newId();
    this.#open.set(id, { value, endsAt: this.#now() + flowMilliseconds });
    for (const [old, { endsAt }] of this.#open) {
      if (endsAt > this.#now() && this.#open.size <= this.#limit) break;
      this.#open.delete(old);
    }
    return id;
  }

  take(id: string): T | null {
    const flow = this.#open.get(id);
    this.#open.delete(id);
    return flow && flow.endsAt > this.#now() ? flow.value : null;
  }
}
