// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { Hono } from 'hono';
import { authRoutes } from './auth/routes.ts';
import type { Config } from './config.ts';
import type { TenantPool } from './db/pool.ts';
import { ApiError, onError } from './http/errors.ts';
import { Limiter, networkOf } from './http/limiter.ts';
import { pages } from './http/pages.ts';
import { sameOrigin, securityHeaders } from './http/security.ts';

export interface AppDeps {
  readonly config: Config;
  readonly control: Database;
  readonly tenants: TenantPool;
  /** The time in milliseconds. */
  readonly now?: () => number;
  /** The folder with the built pages. */
  readonly pagesDir?: string | undefined;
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
  now = Date.now,
  pagesDir = join(import.meta.dir, '../web/dist'),
}: AppDeps): Hono<AppEnv> {
  const limiter = new Limiter(now);
  const app = new Hono<AppEnv>();
  app.onError(onError);
  app.notFound((c) => onError(new ApiError(404, 'not_found', 'There is nothing here.'), c));

  app.use(securityHeaders);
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

  app.get('/healthz', (c) => c.json({ status: 'ok', version: config.version }));
  app.route('/auth', authRoutes({ config, control, tenants, now }, limiter));
  app.route('/', pages(pagesDir));
  return app;
}
