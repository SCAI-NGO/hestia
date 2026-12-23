// SPDX-License-Identifier: AGPL-3.0-only
import {
  EnrolRequest,
  HomeRef,
  type Homes as HomesAnswer,
  NewHome,
  writeEnrolmentCode,
} from 'hestia-protocol';
import { Hono, type MiddlewareHandler } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import { requireSession } from '../auth/sessions.ts';
import type { AccessEnv } from '../http/bearer.ts';
import { ApiError, readBody } from '../http/errors.ts';
import type { Limiter } from '../http/limiter.ts';
import { sizeLimit } from '../http/request.ts';
import { notStored } from '../http/security.ts';
import type { Homes } from './homes.ts';

const small = sizeLimit(4096);

/** The person's own page about their home links, under `/auth/homes`. */
export function homeRoutes(
  { config, control, now }: Required<Pick<AppDeps, 'config' | 'control' | 'now'>>,
  homes: Homes,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  // To be asked after the body, which can take its time: the sign-in may have ended meanwhile.
  const userOf = (request: Request) => requireSession(control, config, request, now).userId;
  app.use(notStored, small);
  app.get('/', (c) => {
    const answer: HomesAnswer = { homes: homes.list(userOf(c.req.raw)) };
    return c.json(answer);
  });
  app.post('/', async (c) => {
    const { name } = await readBody(c, NewHome);
    const { id, secret } = homes.add(userOf(c.req.raw), name);
    return c.json({ id, code: writeEnrolmentCode({ server: config.publicUrl.origin, secret }) });
  });
  app.post('/end', async (c) => {
    const { id } = await readBody(c, HomeRef);
    homes.remove(userOf(c.req.raw), id);
    return c.body(null, 204);
  });
  return app;
}

/** What an app with the right `link` may know, and what the relay asks with that app's token, under `/api/v1/link`. */
export function accessRoutes(homes: Homes, requireLink: MiddlewareHandler<AccessEnv>) {
  const app = new Hono<AppEnv & AccessEnv>();
  app.use(requireLink);
  app.get('/homes', (c) => c.json(homes.accessOf(c.var.access)));
  return app;
}

/** What the program at home asks, and the relay on its behalf, under `/link`. */
export function linkRoutes(homes: Homes, limiter: Limiter): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(notStored, small);
  app.post('/enrol', async (c) => {
    if (!limiter.allow(`enrol:${c.var.address}`, 10)) {
      throw new ApiError(429, 'too_many_requests', 'Too many attempts. Wait a minute.', {
        'Retry-After': '60',
      });
    }
    const home = homes.enrol((await readBody(c, EnrolRequest)).secret);
    if (!home) {
      throw new ApiError(
        410,
        'code_gone',
        'This code was used already or is too old. Make a new one in Hestia.',
      );
    }
    return c.json(home);
  });
  app.get('/home', (c) => {
    const credential = /^Bearer +(\S+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
    const home = credential && homes.homeOf(credential);
    if (!home) throw new ApiError(401, 'unknown_home', 'This home link was removed.');
    return c.json(home);
  });
  return app;
}
