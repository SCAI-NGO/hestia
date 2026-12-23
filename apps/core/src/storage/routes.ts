// SPDX-License-Identifier: AGPL-3.0-only
import {
  type ServerState,
  type Storage as StorageAnswer,
  StorageRef,
  type Usage,
} from 'hestia-protocol';
import { Hono, type MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import type { RequireProof } from '../auth/confirm.ts';
import { endSessions, requireSession } from '../auth/sessions.ts';
import { newId } from '../db/migrate.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { ApiError, readBody } from '../http/errors.ts';
import { sizeLimit } from '../http/request.ts';
import { notStored } from '../http/security.ts';
import { forgetTargetsWithoutApp } from '../targets/targets.ts';
import { bytesIn, freeBytes, roomOf, usageOf } from './room.ts';

type Deps = Required<Pick<AppDeps, 'config' | 'control' | 'tenants' | 'blobs' | 'now'>>;

/** How much an app has stored, and how much more there is room for, under `/api/v1/usage`. */
export function usageRoutes(
  { config, control, tenants }: Pick<Deps, 'config' | 'control' | 'tenants'>,
  requireRecords: MiddlewareHandler<AccessEnv>,
): Hono<AppEnv & AccessEnv> {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireRecords);
  app.get('/', (c) => {
    const { orgId, userId, spaceId, domain } = c.var.access;
    const { limit } = roomOf({ config, control }, userId);
    const [own, all] = tenants.use(orgId, (db) => [
      usageOf(db, spaceId).find((app) => app.domain === domain)?.bytes ?? 0,
      bytesIn(db, spaceId),
    ]);
    // Not how much the others have: that is none of this app's business.
    const left = limit === null ? null : Math.max(0, limit - all);
    return c.json({ bytes: own, left } satisfies Usage);
  });
  return app;
}

/** What the person has stored, app by app, under `/auth/storage`. */
export function storageRoutes(
  { config, control, tenants, blobs, now }: Deps,
  requireProof: RequireProof,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(notStored, sizeLimit(4096));

  app.get('/', (c) => {
    const session = requireSession(control, config, c.req.raw, now, { removed: true });
    const { userId, orgId, spaceId } = session;
    const names = control
      .query<{ domain: string; name: string }, [string]>(
        `SELECT DISTINCT grants.domain, clients.name FROM grants
           JOIN clients ON clients.id = grants.client_id
           WHERE grants.user_id = ? ORDER BY clients.name`,
      )
      .all(userId);
    const answer: StorageAnswer = {
      limit: roomOf({ config, control }, userId).limit,
      apps: tenants
        .use(orgId, (db) => usageOf(db, spaceId))
        .map(({ domain, bytes }) => ({
          domain,
          names: names.filter((app) => app.domain === domain).map(({ name }) => name),
          bytes,
        })),
    };
    return c.json(answer);
  });

  // Also the way out for whoever has lost every device and the recovery key: the app can begin anew.
  app.post('/delete', async (c) => {
    const { proof, domain } = await readBody(c, StorageRef);
    const { userId, orgId, spaceId } = requireSession(control, config, c.req.raw, now);
    requireProof(proof, userId);
    // The accesses first, or a device would store again what is just being deleted.
    control
      .transaction(() => {
        control
          .query(
            `UPDATE grants SET revoked_at = ?
             WHERE user_id = ? AND domain = ? AND revoked_at IS NULL`,
          )
          .run(Math.floor(now() / 1000), userId, domain);
        forgetTargetsWithoutApp(control, userId, domain);
        endSessions(control, userId, { config, request: c.req.raw });
      })
      .immediate();
    blobs.deleteAll(orgId, spaceId, domain);
    tenants.use(orgId, (db) => {
      db.transaction(() => {
        for (const table of ['records', 'envelopes', 'usage']) {
          db.query(`DELETE FROM ${table} WHERE space = ? AND domain = ?`).run(spaceId, domain);
        }
        // The counters stay, so that no revision is ever given twice. The epoch says that what they counted is gone.
        db.query('UPDATE sequences SET epoch = ? WHERE space = ? AND domain = ?').run(
          newId(),
          spaceId,
          domain,
        );
      }).immediate();
    });
    return c.body(null, 204);
  });
  return app;
}

/** How the server is doing, for whoever looks after it, under `/auth/server`. */
export function serverRoutes({ config, control, now }: Pick<Deps, 'config' | 'control' | 'now'>) {
  const app = new Hono<AppEnv>();
  app.use(notStored);
  app.get('/', (c) => {
    if (requireSession(control, config, c.req.raw, now).role !== 'admin') {
      throw new ApiError(403, 'not_admin', 'Only an admin can do this.');
    }
    const backup = control
      .query<{ at: string }, []>(
        "SELECT CAST(value AS TEXT) AS at FROM settings WHERE key = 'last_backup'",
      )
      .get();
    const answer: ServerState = {
      version: config.version,
      freeBytes: freeBytes(config.dataDir),
      reserveBytes: config.diskReserveBytes,
      lastBackup: backup && Number(backup.at),
    };
    return c.json(answer);
  });
  return app;
}
