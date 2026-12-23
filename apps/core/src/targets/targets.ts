// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { isIP } from 'node:net';
import { isBlocked, parseTarget } from 'hestia-net';
import {
  anyTarget,
  type ProxyAccess,
  proxyLimits,
  type TargetRef,
  type Targets as TargetsAnswer,
} from 'hestia-protocol';
import type { Access } from '../http/bearer.ts';
import { ApiError } from '../http/errors.ts';

const waitingSeconds = 7 * 24 * 60 * 60;

type Row = { domain: string; origin: string; approved: number };

/** What apps have asked for and nobody has answered. `now` in seconds. */
export function forgetUnansweredTargets(control: Database, now: number): void {
  control
    .query('DELETE FROM proxy_targets WHERE approved_at IS NULL AND asked_at <= ?')
    .run(now - waitingSeconds);
}

/** After an app was removed: what it may reach goes too, unless another address uses the same domain. */
export function forgetTargetsWithoutApp(control: Database, userId: string, domain: string): void {
  control
    .query(
      `DELETE FROM proxy_targets WHERE user_id = ?1 AND domain = ?2 AND NOT EXISTS
         (SELECT 1 FROM grants WHERE user_id = ?1 AND domain = ?2 AND revoked_at IS NULL)`,
    )
    .run(userId, domain);
}

/** Which addresses each app may reach through the proxy. The person decides, app by app. */
export class Targets {
  readonly #control: Database;
  readonly #now: () => number;

  constructor(control: Database, now: () => number) {
    this.#control = control;
    this.#now = now;
  }

  accessOf({ userId, domain, grantId, expiresAt }: Access): ProxyAccess {
    const { origin } = this.#control
      .query<{ origin: string }, [string]>(
        `SELECT clients.origin FROM grants JOIN clients ON clients.id = grants.client_id
         WHERE grants.id = ?`,
      )
      .get(grantId) ?? { origin: '' };
    const rows = this.#rows(userId).filter((row) => row.domain === domain);
    return { origin, expiresAt, ...summed(rows) };
  }

  /** An app asks. True if it may go there already. */
  ask({ userId, domain }: Access, raw: string): boolean {
    const target = parseTarget(raw);
    const host = target?.url.hostname.replace(/^\[(.*)\]$/, '$1') ?? '';
    const isOrigin = target?.url.href === `${target?.origin}/`;
    if (!target || !isOrigin || (isIP(host) && isBlocked(host))) {
      throw new ApiError(
        400,
        'bad_target',
        'An address looks like https://api.example.com, without a path, and is on the internet.',
      );
    }
    return this.#control
      .transaction(() => {
        forgetUnansweredTargets(this.#control, this.#seconds());
        const known = this.#rows(userId).filter((row) => row.domain === domain);
        const { any, targets } = summed(known);
        if (any) return true;
        const same = targets.find(({ origin }) => origin === target.origin);
        if (same) return same.approved;
        if (targets.filter(({ approved }) => !approved).length >= proxyLimits.waiting) {
          throw new ApiError(
            409,
            'too_many_waiting',
            `${proxyLimits.waiting} addresses are waiting for an answer in Hestia already.`,
          );
        }
        this.#control
          .query(
            'INSERT INTO proxy_targets (user_id, domain, origin, asked_at) VALUES (?, ?, ?, ?)',
          )
          .run(userId, domain, target.origin, this.#seconds());
        return false;
      })
      .immediate();
  }

  list(userId: string): TargetsAnswer {
    forgetUnansweredTargets(this.#control, this.#seconds());
    const apps = this.#control
      .query<{ domain: string; origin: string }, [string]>(
        `SELECT DISTINCT grants.domain, clients.origin
         FROM grants JOIN clients ON clients.id = grants.client_id
         WHERE grants.user_id = ? AND grants.revoked_at IS NULL
           AND ' ' || grants.scopes || ' ' LIKE '% proxy %'
           AND EXISTS (SELECT 1 FROM refresh_tokens WHERE grant_id = grants.id)
         ORDER BY grants.domain, clients.origin`,
      )
      .all(userId);
    const rows = this.#rows(userId);
    const domains = [...new Set([...apps, ...rows].map(({ domain }) => domain))].sort();
    const home = this.#control
      .query('SELECT 1 FROM homes WHERE owner_user_id = ? AND credential_hash IS NOT NULL LIMIT 1')
      .get(userId);
    return {
      apps: domains.map((domain) => ({
        domain,
        origins: apps.filter((app) => app.domain === domain).map(({ origin }) => origin),
        ...summed(rows.filter((row) => row.domain === domain)),
      })),
      hasHome: home !== null,
    };
  }

  /** Only what an app waits for, so that nobody approves something they were not shown. */
  approve(userId: string, { domain, origin }: TargetRef): void {
    const isThere = this.list(userId).apps.some((app) => app.domain === domain);
    if (origin === anyTarget && isThere) {
      this.#control
        .query(
          `INSERT INTO proxy_targets (user_id, domain, origin, asked_at, approved_at)
           VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT DO NOTHING`,
        )
        .run(userId, domain, origin, this.#seconds());
      return;
    }
    const { changes } = this.#control
      .query(
        `UPDATE proxy_targets SET approved_at = coalesce(approved_at, ?)
         WHERE user_id = ? AND domain = ? AND origin = ?`,
      )
      .run(this.#seconds(), userId, domain, origin);
    if (changes === 0) {
      throw new ApiError(409, 'not_asked', 'No app is waiting for this address any more.');
    }
  }

  /** Refuses what waits, and takes back what was approved. */
  end(userId: string, { domain, origin }: TargetRef): void {
    this.#control
      .query('DELETE FROM proxy_targets WHERE user_id = ? AND domain = ? AND origin = ?')
      .run(userId, domain, origin);
  }

  #rows(userId: string): Row[] {
    return this.#control
      .query<Row, [string]>(
        `SELECT domain, origin, approved_at IS NOT NULL AS approved FROM proxy_targets
         WHERE user_id = ? ORDER BY approved, origin`,
      )
      .all(userId);
  }

  #seconds(): number {
    return Math.floor(this.#now() / 1000);
  }
}

const summed = (rows: readonly Row[]) => ({
  any: rows.some(({ origin }) => origin === anyTarget),
  targets: rows
    .filter(({ origin }) => origin !== anyTarget)
    .map(({ origin, approved }) => ({ origin, approved: approved === 1 })),
});
