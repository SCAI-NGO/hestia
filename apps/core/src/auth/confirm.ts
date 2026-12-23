// SPDX-License-Identifier: AGPL-3.0-only
import { server } from '@serenity-kit/opaque';
import {
  type ConfirmResponse,
  ConfirmStartRequest,
  LoginFinishRequest,
  type LoginStartResponse,
  PasswordFinishRequest,
  PasswordStartRequest,
  type SetupStartResponse,
} from 'hestia-protocol';
import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../app.ts';
import { ApiError, readBody } from '../http/errors.ts';
import { Limiter } from '../http/limiter.ts';
import { sizeLimit } from '../http/request.ts';
import { notStored } from '../http/security.ts';
import { attempt, badMessage, Flows, flowGone, isUsableRecord, opaqueKeys } from './opaque.ts';
import { recordOf } from './people.ts';
import { endSessions, requireSession } from './sessions.ts';

type Deps = Required<Pick<AppDeps, 'config' | 'control' | 'now'>>;
const small = sizeLimit(4096);

/** Uses up the proof that the person has just typed their password. Throws if it is none of theirs. */
export type RequireProof = (proof: string, userId: string) => void;

export const proofOf =
  (confirmed: Flows<string>): RequireProof =>
  (proof, userId) => {
    if (confirmed.take(proof) === userId) return;
    throw new ApiError(403, 'not_confirmed', 'Type your password again to confirm this.');
  };

/** The password once more, for whoever is signed in, under `/auth/confirm`. `confirmed` remembers who gave it. */
export function confirmRoutes({ config, control, now }: Deps, confirmed: Flows<string>) {
  const { serverSetup } = opaqueKeys(control);
  const flows = new Flows<{ userId: string; record: string; serverLoginState: string }>(now);
  const attempts = new Limiter(now);
  const app = new Hono<AppEnv>();
  app.use(notStored, small);

  app.post('/start', async (c) => {
    const { startLoginRequest } = await readBody(c, ConfirmStartRequest);
    const { userId } = requireSession(control, config, c.req.raw, now);
    // By person: whoever sits at an unlocked browser must not get further by changing the network.
    attempts.require(userId, 10);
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

/** A new password for whoever is signed in and knows the old one, under `/auth/password`. */
export function passwordRoutes({ config, control, now }: Deps, requireProof: RequireProof) {
  const keys = opaqueKeys(control);
  const flows = new Flows<string>(now);
  const app = new Hono<AppEnv>();
  app.use(notStored, small);

  app.post('/start', async (c) => {
    const { registrationRequest } = await readBody(c, PasswordStartRequest);
    const { userId } = requireSession(control, config, c.req.raw, now);
    const { serverSetup } = keys;
    const answer = attempt(() =>
      server.createRegistrationResponse({
        serverSetup,
        userIdentifier: userId,
        registrationRequest,
      }),
    );
    if (!answer) throw badMessage();
    return c.json({ flowId: flows.add(userId), ...answer } satisfies SetupStartResponse);
  });

  app.post('/finish', async (c) => {
    const { proof, flowId, registrationRecord: record } = await readBody(c, PasswordFinishRequest);
    const { userId } = requireSession(control, config, c.req.raw, now);
    requireProof(proof, userId);
    if (flows.take(flowId) !== userId) throw flowGone();
    // Stored unread, a broken one would lock the person out.
    if (!isUsableRecord(keys, record)) throw badMessage();
    control
      .transaction(() => {
        control.query('UPDATE users SET opaque_record = ? WHERE id = ?').run(record, userId);
        // Whoever knew the old one is out. The apps stay: ending them is a button of its own.
        endSessions(control, userId, { config, request: c.req.raw });
        // And a link for a forgotten password would set yet another one.
        control.query('DELETE FROM invitations WHERE user_id = ?').run(userId);
      })
      .immediate();
    return c.body(null, 204);
  });
  return app;
}
