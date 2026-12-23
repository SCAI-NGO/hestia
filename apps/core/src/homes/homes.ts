// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { type Homes as HomesAnswer, homesPerPerson, type LinkAccess } from 'hestia-protocol';
import type { Access } from '../http/bearer.ts';
import { ApiError } from '../http/errors.ts';
import { hash, newSecret } from '../oauth/tokens.ts';

const enrolSeconds = 600;
/** The relay asks about each home every 30 seconds. After this long without a question, the home is offline. */
const onlineMs = 45_000;

type Row = { id: string; name: string; enrolled: number };

/** Those whose code nobody has used in time. `now` in seconds. */
export function forgetUnusedHomes(control: Database, now: number): void {
  control.query('DELETE FROM homes WHERE enrol_expires_at <= ?').run(now);
}

/** The programs at people's homes: who owns them, and which are there. */
export class Homes {
  readonly #control: Database;
  readonly #now: () => number;
  /** When the relay last asked, in milliseconds. In memory: after a restart it asks again within seconds. */
  readonly #seen = new Map<string, number>();

  constructor(control: Database, now: () => number) {
    this.#control = control;
    this.#now = now;
  }

  list(userId: string): HomesAnswer['homes'] {
    this.#forgetUnused();
    return this.#control
      .query<Row, [string]>(
        `SELECT id, name, credential_hash IS NOT NULL AS enrolled FROM homes
         WHERE owner_user_id = ? ORDER BY created_at, id`,
      )
      .all(userId)
      .map(({ id, name, enrolled }) => ({
        id,
        name,
        enrolled: enrolled === 1,
        online: this.#isOnline(id),
      }));
  }

  /** Returns the secret with which the program at home fetches its credential. */
  add(userId: string, name: string): { id: string; secret: string } {
    const id = randomBytes(16).toString('base64url');
    const secret = newSecret();
    this.#control
      .transaction(() => {
        this.#forgetUnused();
        const { count } = this.#control
          .query<{ count: number }, [string]>(
            'SELECT count(*) AS count FROM homes WHERE owner_user_id = ?',
          )
          .get(userId) ?? { count: 0 };
        if (count >= homesPerPerson) {
          throw new ApiError(
            409,
            'too_many_homes',
            `There can be ${homesPerPerson} home links. Remove one first.`,
          );
        }
        this.#control
          .query(
            `INSERT INTO homes (id, owner_user_id, name, enrol_hash, enrol_expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(id, userId, name, hash(secret), this.#seconds() + enrolSeconds, this.#seconds());
      })
      .immediate();
    return { id, secret };
  }

  remove(userId: string, id: string): void {
    this.#control.query('DELETE FROM homes WHERE id = ? AND owner_user_id = ?').run(id, userId);
  }

  /** Works once. */
  enrol(secret: string): { id: string; name: string; credential: string } | null {
    this.#forgetUnused();
    const credential = newSecret();
    const home = this.#control
      .query<{ id: string; name: string }, [Uint8Array, Uint8Array]>(
        `UPDATE homes SET credential_hash = ?, enrol_hash = NULL, enrol_expires_at = NULL
         WHERE enrol_hash = ? RETURNING id, name`,
      )
      .get(hash(credential), hash(secret));
    return home && { ...home, credential };
  }

  /** Whose credential it is. Being asked means that the home is there, since only the relay asks. */
  homeOf(credential: string): { id: string } | null {
    const home = this.#control
      .query<{ id: string }, [Uint8Array]>(
        `SELECT homes.id FROM homes JOIN users ON users.id = homes.owner_user_id
         WHERE credential_hash = ? AND users.status = 'active'`,
      )
      .get(hash(credential));
    if (home) this.#seen.set(home.id, this.#now());
    return home;
  }

  accessOf({ userId, grantId, expiresAt }: Access): LinkAccess {
    const { origin } = this.#control
      .query<{ origin: string }, [string]>(
        `SELECT clients.origin FROM grants JOIN clients ON clients.id = grants.client_id
         WHERE grants.id = ?`,
      )
      .get(grantId) ?? { origin: '' };
    const homes = this.list(userId)
      .filter(({ enrolled }) => enrolled)
      .map(({ id, name, online }) => ({ id, name, online }));
    return { origin, expiresAt, homes };
  }

  #isOnline(id: string): boolean {
    return this.#now() - (this.#seen.get(id) ?? Number.NEGATIVE_INFINITY) < onlineMs;
  }

  #forgetUnused(): void {
    forgetUnusedHomes(this.#control, this.#seconds());
  }

  #seconds(): number {
    return Math.floor(this.#now() / 1000);
  }
}
