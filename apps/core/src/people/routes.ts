// SPDX-License-Identifier: AGPL-3.0-only
import { server } from '@serenity-kit/opaque';
import {
  type ConfirmResponse,
  ConfirmStartRequest,
  InvitationRef,
  type JoinDetails,
  JoinRequest,
  JoinStartRequest,
  LoginFinishRequest,
  type LoginStartResponse,
  NewInvitation,
  PersonChange,
  PersonRef,
  SetupFinishRequest,
  type SetupStartResponse,
} from 'hestia-protocol';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import {
  attempt,
  badMessage,
  Flows,
  flowGone,
  isUsableRecord,
  opaqueKeys,
} from '../auth/opaque.ts';
import { recordOf } from '../auth/people.ts';
import { requireSession, signInHere } from '../auth/sessions.ts';
import { newId } from '../db/migrate.ts';
import { ApiError, readBody } from '../http/errors.ts';
import { Limiter } from '../http/limiter.ts';
import { sizeLimit } from '../http/request.ts';
import { notStored } from '../http/security.ts';
import type { People } from './people.ts';

type Deps = Required<Pick<AppDeps, 'config' | 'control' | 'now'>>;
const small = sizeLimit(4096);

/** For whoever has a link: coming in, or setting a new password. Under `/auth/join`. */
export function joinRoutes(
  { config, control, now }: Deps,
  people: People,
  limiter: Limiter,
): Hono<AppEnv> {
  const keys = opaqueKeys(control);
  const flows = new Flows<{ secret: string; userId: string; username: string }>(now);
  const app = new Hono<AppEnv>();
  app.use(notStored, small);
  app.use(async (c, next) => {
    // Nobody guesses 256 bits. This is only so that nobody keeps the server busy.
    limiter.require(`join:${c.var.address}`, 30);
    await next();
  });

  app.post('/look', async (c) => {
    const { userId: _, ...details } = people.look((await readBody(c, JoinRequest)).secret);
    return c.json(details satisfies JoinDetails);
  });

  app.post('/start', async (c) => {
    const { secret, username: typed, registrationRequest } = await readBody(c, JoinStartRequest);
    const { userId: renewed, username: theirs = '' } = people.look(secret);
    const username = renewed === null ? people.checkNew(typed) : theirs;
    const userId = renewed ?? newId();
    const { serverSetup } = keys;
    const answer = attempt(() =>
      server.createRegistrationResponse({
        serverSetup,
        userIdentifier: userId,
        registrationRequest,
      }),
    );
    if (!answer) throw badMessage();
    const response: SetupStartResponse = {
      flowId: flows.add({ secret, userId, username }),
      ...answer,
    };
    return c.json(response);
  });

  app.post('/finish', async (c) => {
    const { flowId, registrationRecord: record } = await readBody(c, SetupFinishRequest);
    const flow = flows.take(flowId);
    if (!flow) throw flowGone();
    // Stored unread, a broken one would use up the link for an account nobody can sign in to.
    if (!isUsableRecord(keys, record)) throw badMessage();
    const { secret, ...person } = flow;
    signInHere(c, control, config, people.join(secret, { ...person, record }));
    return c.body(null, 204);
  });
  return app;
}

/** The password once more, for whoever is signed in, under `/auth/confirm`. `confirmed` remembers who gave it. */
export function confirmRoutes({ config, control, now }: Deps, confirmed: Flows<string>) {
  const { serverSetup } = opaqueKeys(control);
  const flows = new Flows<{ userId: string; record: string; serverLoginState: string }>(now);
  const attempts = new Limiter(now);
  const app = new Hono<AppEnv>();
  app.use(notStored, small);

  app.post('/start', async (c) => {
    const { userId } = requireSession(control, config, c.req.raw, now);
    // By person: whoever sits at an unlocked browser must not get further by changing the network.
    attempts.require(userId, 10);
    const { startLoginRequest } = await readBody(c, ConfirmStartRequest);
    const record = recordOf(control, userId);
    const started =
      record &&
      attempt(() =>
        server.startLogin({
          serverSetup,
          userIdentifier: userId,
          registrationRecord: record,
          startLoginRequest,
        }),
      );
    if (!started) throw badMessage();
    const { serverLoginState, loginResponse } = started;
    const response: LoginStartResponse = {
      flowId: flows.add({ userId, record, serverLoginState }),
      loginResponse,
    };
    return c.json(response);
  });

  app.post('/finish', async (c) => {
    const { flowId, finishLoginRequest } = await readBody(c, LoginFinishRequest);
    const { userId } = requireSession(control, config, c.req.raw, now);
    const flow = flows.take(flowId);
    if (!flow || flow.userId !== userId) throw flowGone();
    const { record, serverLoginState } = flow;
    const finished = attempt(() => server.finishLogin({ serverLoginState, finishLoginRequest }));
    if (!finished || recordOf(control, userId) !== record) {
      throw new ApiError(403, 'password_wrong', 'This is not your password.');
    }
    const response: ConfirmResponse = { proof: confirmed.add(userId) };
    return c.json(response);
  });
  return app;
}

/** The admins' page, under `/auth/people`. Who may do what is decided in `People`, at the moment it is done. */
export function peopleRoutes(
  { config, control, now }: Deps,
  people: People,
  confirmed: Flows<string>,
): Hono<AppEnv> {
  const userOf = (request: Request) => requireSession(control, config, request, now).userId;
  const requireProof = (proof: string, userId: string) => {
    if (confirmed.take(proof) === userId) return;
    throw new ApiError(403, 'not_confirmed', 'Type your password again to confirm this.');
  };
  const app = new Hono<AppEnv>();
  app.use(notStored, small);

  app.get('/', (c) => c.json(people.list(userOf(c.req.raw))));
  app.post('/invite', async (c) => {
    const { proof, ...invitation } = await readBody(c, NewInvitation);
    const userId = userOf(c.req.raw);
    requireProof(proof, userId);
    return c.json(people.invite(userId, invitation));
  });
  app.post('/withdraw', async (c) => {
    const { id } = await readBody(c, InvitationRef);
    people.withdraw(userOf(c.req.raw), id);
    return c.body(null, 204);
  });
  app.post('/change', async (c) => {
    const { proof, id, change } = await readBody(c, PersonChange);
    const userId = userOf(c.req.raw);
    requireProof(proof, userId);
    people.change(userId, id, change);
    return c.body(null, 204);
  });
  app.post('/link', async (c) => {
    const { proof, id } = await readBody(c, PersonRef);
    const userId = userOf(c.req.raw);
    requireProof(proof, userId);
    return c.json(people.renew(userId, id));
  });
  return app;
}
