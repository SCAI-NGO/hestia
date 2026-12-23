// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { Hono } from 'hono';
import { confirmRoutes, passwordRoutes, proofOf } from './auth/confirm.ts';
import { Flows } from './auth/opaque.ts';
import { authRoutes } from './auth/routes.ts';
import { blobRoutes } from './blobs/routes.ts';
import type { BlobStore } from './blobs/store.ts';
import type { Config } from './config.ts';
import { connectionRoutes } from './connections/routes.ts';
import type { TenantPool } from './db/pool.ts';
import { envelopeRoutes } from './envelopes/routes.ts';
import { eventRoutes } from './events/routes.ts';
import type { Signals } from './events/signals.ts';
import { Homes } from './homes/homes.ts';
import { accessRoutes, homeRoutes, linkRoutes } from './homes/routes.ts';
import { bearer } from './http/bearer.ts';
import { openToAll, openToApproved } from './http/cors.ts';
import { ApiError, onError } from './http/errors.ts';
import { Limiter, networkOf } from './http/limiter.ts';
import type { Metrics } from './http/metrics.ts';
import { pages } from './http/pages.ts';
import { notStored, sameOrigin, securityHeaders } from './http/security.ts';
import { discoveryRoutes, oauthRoutes } from './oauth/routes.ts';
import { People } from './people/people.ts';
import { joinRoutes, peopleRoutes } from './people/routes.ts';
import { recordRoutes } from './records/routes.ts';
import { serverRoutes, storageRoutes, usageRoutes } from './storage/routes.ts';
import { proxyRoutes, targetRoutes } from './targets/routes.ts';
import { Targets } from './targets/targets.ts';

export interface AppDeps {
  readonly config: Config;
  readonly control: Database;
  readonly tenants: TenantPool;
  readonly signals: Signals;
  readonly blobs: BlobStore;
  /** The time in milliseconds. */
  readonly now?: () => number;
  /** The folder with the built pages. */
  readonly pagesDir?: string | undefined;
  readonly metrics?: Metrics | undefined;
}

export interface AppEnv {
  /** `address` is the socket's, which only the listening server knows (main.ts). */
  Bindings: { readonly address?: string | undefined };
  /** `address` is the client's as `networkOf` gives it, for counting attempts. */
  Variables: { address: string };
}

/** The core's HTTP interface, without a listening socket, so tests can call it directly. */
export function createApp({
  config,
  control,
  tenants,
  signals,
  blobs,
  now = Date.now,
  pagesDir = join(import.meta.dir, '../web/dist'),
  metrics,
}: AppDeps): Hono<AppEnv> {
  const limiter = new Limiter(now);
  const requireBearer = bearer({ config, control, now });
  const app = new Hono<AppEnv>();
  app.onError(onError);
  app.notFound((c) => onError(new ApiError(404, 'not_found', 'There is nothing here.'), c));

  // Outermost, to see what all the others answer.
  if (metrics) app.use(metrics.middleware);
  app.use(securityHeaders(config.publicUrl));
  app.use(async (c, next) => {
    // Only the last value is the proxy's own; the ones before it are whatever the client sent.
    const forwarded = config.behindProxy
      ? c.req.header('X-Forwarded-For')?.split(',').at(-1)?.trim()
      : undefined;
    // Without a listening server, as in tests, there is no `env` at all.
    c.set('address', networkOf(forwarded || c.env?.address || 'unknown'));
    await next();
  });
  app.use('/auth/*', sameOrigin(config.publicUrl));
  app.use('/oauth/approve/*', sameOrigin(config.publicUrl));
  // An app must find the server and register before anyone can approve it.
  for (const path of ['/.well-known/*', '/oauth/register']) {
    app.use(path, openToAll);
  }
  for (const path of ['/oauth/token', '/oauth/revoke', '/api/v1/*'])
    app.use(path, openToApproved(control));
  app.use('/api/v1/*', notStored);

  app.get('/healthz', (c) => c.json({ status: 'ok', version: config.version }));
  app.route('/auth', authRoutes({ config, control, tenants, now }, limiter));
  const people = new People({ config, control, tenants, now });
  // Without a group as well: the command line makes sign-in links for a forgotten password.
  app.route('/auth/join', joinRoutes({ config, control, now }, people, limiter));
  const confirmed = new Flows<string>(now);
  const requireProof = proofOf(confirmed);
  app.route('/auth/confirm', confirmRoutes({ config, control, now }, confirmed));
  app.route('/auth/password', passwordRoutes({ config, control, now }, requireProof));
  app.route('/auth/storage', storageRoutes({ config, control, tenants, blobs, now }, requireProof));
  app.route('/auth/server', serverRoutes({ config, control, now }));
  if (config.group) {
    app.route('/auth/people', peopleRoutes({ config, control, now }, people, requireProof));
  }
  app.route('/.well-known', discoveryRoutes(config));
  app.route('/oauth', oauthRoutes({ config, control, now }, limiter));
  app.route(
    '/api/v1/records',
    recordRoutes({ config, control, tenants, signals, now }, requireBearer('records')),
  );
  app.route('/api/v1/usage', usageRoutes({ config, control, tenants }, requireBearer('records')));
  app.route(
    '/api/v1/events',
    eventRoutes({ control, tenants, signals, now }, requireBearer('records')),
  );
  app.route('/api/v1/envelopes', envelopeRoutes({ tenants, now }, requireBearer('records')));
  app.route('/api/v1/connections', connectionRoutes({ control, now }, requireBearer('records')));
  app.route('/api/v1/blobs', blobRoutes({ config, control, blobs }, requireBearer('blobs')));
  if (config.homeLink) {
    const homes = new Homes(control, now);
    app.route('/auth/homes', homeRoutes({ config, control, now }, homes));
    app.route('/link', linkRoutes(homes, limiter));
    app.route('/api/v1/link', accessRoutes(homes, requireBearer('link')));
  }
  if (config.proxy) {
    const targets = new Targets(control, now);
    app.route('/auth/targets', targetRoutes({ config, control, now }, targets));
    app.route('/api/v1/proxy/targets', proxyRoutes(targets, requireBearer('proxy')));
  }
  app.route('/', pages(pagesDir));
  return app;
}
