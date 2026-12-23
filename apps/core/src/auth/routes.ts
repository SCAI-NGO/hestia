// SPDX-License-Identifier: AGPL-3.0-only
import { server } from '@serenity-kit/opaque';
import {
  AppRef,
  type AuthState,
  type ConnectedApps,
  LoginFinishRequest,
  LoginStartRequest,
  type LoginStartResponse,
  SetupFinishRequest,
  SetupStartRequest,
  type SetupStartResponse,
} from 'hestia-protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppDeps, AppEnv } from '../app.ts';
import { newId } from '../db/migrate.ts';
import { ApiError, readBody } from '../http/errors.ts';
import { Limiter } from '../http/limiter.ts';
import { connectedApps, endApp } from './apps.ts';
import {
  attempt,
  badMessage,
  decoyIdentity,
  Flows,
  flowGone,
  isUsableRecord,
  opaqueKeys,
} from './opaque.ts';
import { addPerson, graceSeconds, normaliseUsername, recordOf } from './people.ts';
import {
  createSession,
  endSessions,
  readSession,
  requireSession,
  signInHere,
  signOutHere,
} from './sessions.ts';
import { checkSetupToken, hasAccount } from './setup-token.ts';

const attemptsPerMinute = 10;
/**
 * Higher, since anyone can use up someone else's: it only has to stop guessing from many addresses at once.
 */
const attemptsPerName = 100;

interface User {
  readonly id: string;
  readonly opaque_record: string;
  readonly status: string;
}

/** Setting up, signing in and out, under `/auth`. */
export function authRoutes(
  {
    config,
    control,
    tenants,
    now,
  }: Required<Pick<AppDeps, 'config' | 'control' | 'tenants' | 'now'>>,
  limiter: Limiter,
): Hono<AppEnv> {
  const keys = opaqueKeys(control);
  const setups = new Flows<{ readonly userId: string; readonly username: string }>(now);
  const logins = new Flows<{
    readonly userId: string;
    readonly record: string | null;
    readonly serverLoginState: string;
  }>(now);

  // Apart from the addresses, so that neither can fill up the other.
  const usernames = new Limiter(now);

  const alreadySetUp = () =>
    new ApiError(409, 'already_set_up', 'This server already has its account.');

  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use(
    bodyLimit({
      maxSize: 16 * 1024,
      onError: () => {
        throw new ApiError(413, 'too_large', 'The request is too large.');
      },
    }),
  );

  app.get('/state', (c) => {
    const session = readSession(control, config, c.req.raw, now);
    const user =
      session &&
      control
        .query<{ username: string }, [string]>('SELECT username FROM users WHERE id = ?')
        .get(session.userId);
    const state: AuthState = {
      needsSetup: !hasAccount(control),
      signedIn: user !== null,
      ...(user && { username: user.username }),
      ...(config.group &&
        session?.role === 'admin' &&
        session.removedAt === null && { managesPeople: true }),
      ...(session?.role === 'admin' && session.removedAt === null && { isAdmin: true }),
      ...(session &&
        session.removedAt !== null && { deletedFrom: session.removedAt + graceSeconds }),
      ...(session && config.appUrl && { appUrl: config.appUrl }),
      brand: { name: config.brandName },
    };
    return c.json(state);
  });

  app.post('/setup/start', async (c) => {
    limiter.require(`setup:${c.var.address}`, attemptsPerMinute);
    const body = await readBody(c, SetupStartRequest);
    if (hasAccount(control)) throw alreadySetUp();
    if (!checkSetupToken(control, body.setupToken)) {
      throw new ApiError(
        403,
        'setup_token_wrong',
        'This is not the current setup token. The server prints it when it starts.',
      );
    }
    const username = normaliseUsername(body.username);
    const userId = newId();
    const answer = attempt(() =>
      server.createRegistrationResponse({
        serverSetup: keys.serverSetup,
        userIdentifier: userId,
        registrationRequest: body.registrationRequest,
      }),
    );
    if (!answer) throw badMessage();
    const response: SetupStartResponse = { flowId: setups.add({ userId, username }), ...answer };
    return c.json(response);
  });

  app.post('/setup/finish', async (c) => {
    const { flowId, registrationRecord } = await readBody(c, SetupFinishRequest);
    const flow = setups.take(flowId);
    if (!flow) throw flowGone();
    // Stored unread, a broken one would claim the server for an account nobody can sign in to.
    if (!isUsableRecord(keys, registrationRecord)) throw badMessage();
    signInHere(c, control, config, createAccount(flow.userId, flow.username, registrationRecord));
    return c.body(null, 204);
  });

  // All or nothing, and immediate: of two people who finish at once, the second finds the first one's account.
  const createAccount = (userId: string, username: string, record: string): string =>
    control
      .transaction(() => {
        if (hasAccount(control)) throw alreadySetUp();
        const orgId = newId();
        const seconds = Math.floor(now() / 1000);
        control
          .query(
            "INSERT INTO organisations (id, name, status, created_at) VALUES (?, ?, 'active', ?)",
          )
          .run(orgId, username, seconds);
        addPerson(control, { id: userId, orgId, username, record, role: 'admin', seconds });
        control.run("DELETE FROM settings WHERE key = 'setup_token'");
        // Creates the organisation's database; if that fails, there is no account either. If the commit fails after it,
        // an unused folder stays under orgs/: harmless, since the next attempt has a new ID.
        tenants.use(orgId, () => {});
        return createSession(control, userId, now);
      })
      .immediate();

  app.post('/login/start', async (c) => {
    // First, so that an address over its limit uses up nothing of a username.
    limiter.require(`login:${c.var.address}`, attemptsPerMinute);
    const body = await readBody(c, LoginStartRequest);
    const username = normaliseUsername(body.username);
    usernames.require(username, attemptsPerName);
    const user = control
      .query<User, [string]>('SELECT id, opaque_record, status FROM users WHERE username = ?')
      .get(username);
    // Computed for known usernames too, to keep the two close in time. Not equal: with a record the library takes some
    // microseconds longer.
    const decoy = decoyIdentity(keys, username);
    const userId = user?.id ?? decoy;
    // Without a record the library answers just as plausibly, and no finish can succeed.
    const record = user && user.status !== 'suspended' ? user.opaque_record : null;
    const started = attempt(() =>
      server.startLogin({
        serverSetup: keys.serverSetup,
        userIdentifier: userId,
        registrationRecord: record,
        startLoginRequest: body.startLoginRequest,
      }),
    );
    if (!started) throw badMessage();
    const { serverLoginState, loginResponse } = started;
    const response: LoginStartResponse = {
      flowId: logins.add({ userId, record, serverLoginState }),
      loginResponse,
    };
    return c.json(response);
  });

  app.post('/login/finish', async (c) => {
    const { flowId, finishLoginRequest } = await readBody(c, LoginFinishRequest);
    const flow = logins.take(flowId);
    if (!flow) throw flowGone();
    const { userId, record, serverLoginState } = flow;
    const finished = attempt(() => server.finishLogin({ serverLoginState, finishLoginRequest }));
    // The password may have been replaced since the start, and then the old one must not get in any more.
    if (!finished || recordOf(control, userId) !== record) {
      throw new ApiError(401, 'login_failed', 'Username or password is wrong.');
    }
    signInHere(c, control, config, createSession(control, userId, now));
    return c.body(null, 204);
  });

  app.get('/apps', (c) => {
    const { userId } = requireSession(control, config, c.req.raw, now, { removed: true });
    const answer: ConnectedApps = { apps: connectedApps(control, userId) };
    return c.json(answer);
  });

  app.post('/apps/end', async (c) => {
    const app = await readBody(c, AppRef);
    const { userId } = requireSession(control, config, c.req.raw, now, { removed: true });
    control
      .transaction(() => {
        endApp(control, userId, app, Math.floor(now() / 1000));
        endSessions(control, userId, { config, request: c.req.raw });
      })
      .immediate();
    return c.body(null, 204);
  });

  app.post('/logout', (c) => {
    signOutHere(c, control, config);
    return c.body(null, 204);
  });

  return app;
}
