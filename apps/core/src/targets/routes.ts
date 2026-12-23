// SPDX-License-Identifier: AGPL-3.0-only
import { type TargetAnswer, TargetRef, TargetRequest } from 'hestia-protocol';
import { Hono, type MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import { requireSession } from '../auth/sessions.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { readBody } from '../http/errors.ts';
import { sizeLimit } from '../http/request.ts';
import { notStored } from '../http/security.ts';
import type { Targets } from './targets.ts';

const small = sizeLimit(4096);

/** Where the person decides which addresses their apps may reach, under `/auth/targets`. */
export function targetRoutes(
  { config, control, now }: Required<Pick<AppDeps, 'config' | 'control' | 'now'>>,
  targets: Targets,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  // To be asked after the body, which can take its time: the sign-in may have ended meanwhile.
  const userOf = (request: Request) => requireSession(control, config, request, now).userId;
  app.use(notStored, small);
  app.get('/', (c) => c.json(targets.list(userOf(c.req.raw))));
  app.post('/approve', async (c) => {
    const target = await readBody(c, TargetRef);
    targets.approve(userOf(c.req.raw), target);
    return c.body(null, 204);
  });
  app.post('/end', async (c) => {
    const target = await readBody(c, TargetRef);
    targets.end(userOf(c.req.raw), target);
    return c.body(null, 204);
  });
  return app;
}

/**
 * What an app may reach and how it asks for more, under `/api/v1/proxy/targets`. `/api/v1/proxy` itself is the proxy,
 * a program of its own (apps/proxy), which asks here with the app's token.
 */
export function proxyRoutes(targets: Targets, requireProxy: MiddlewareHandler<AccessEnv>) {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireProxy, small);
  app.get('/', (c) => c.json(targets.accessOf(c.var.access)));
  app.post('/', async (c) => {
    const { origin } = await readBody(c, TargetRequest);
    const answer: TargetAnswer = {
      status: targets.ask(c.var.access, origin) ? 'approved' : 'waiting',
    };
    return c.json(answer);
  });
  return app;
}
