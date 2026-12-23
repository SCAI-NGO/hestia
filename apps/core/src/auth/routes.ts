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
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, setCookie } from 'hono/cookie';
import type { AppDeps, AppEnv } from '../app.ts';
import { newId } from '../db/migrate.ts';
import { ApiError, readBody } from '../http/errors.ts';
import { Limiter } from '../http/limiter.ts';
import { connectedApps, endApp } from './apps.ts';
import { attempt, decoyIdentity, Flows, isUsableRecord, opaqueKeys } from './opaque.ts';
import {
  createSession,
  endSession,
  endSessions,
  readSession,
  requireSession,
  sessionCookie,
  sessionSeconds,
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

/** One spelling for all the ways to type a username. Throws `bad_username` if it is none. */
export function normaliseUsername(raw: string): string {
  const username = raw.normalize('NFKC').trim().toLowerCase();
  if (!/^[\p{L}\p{Nd}._-]{1,64}$/u.test(username)) {
    throw new ApiError(
      400,
      'bad_username',
      'A username has 1 to 64 letters, digits, dots, underscores or hyphens.',
    );
  }
  return username;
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
  const logins = new Flows<{ readonly userId: string; readonly serverLoginState: string }>(now);

  // Apart from the addresses, so that neither can fill up the other.
  const usernames = new Limiter(now);

  const limit = (counter: Limiter, key: string, perMinute = attemptsPerMinute) => {
    if (counter.allow(key, perMinute)) return;
    throw new ApiError(429, 'too_many_requests', 'Too many attempts. Wait a minute.', {
      'Retry-After': '60',
    });
  };
  const flowGone = () => new ApiError(410, 'flow_gone', 'This took too long. Start again.');
  const alreadySetUp = () =>
    new ApiError(409, 'already_set_up', 'This server already has its account.');
  const badMessage = () =>
    new ApiError(400, 'bad_request', 'The request does not have the expected form.');

  const secure = config.publicUrl.protocol === 'https:';
  const signIn = (c: Context, token: string) =>
    setCookie(c, sessionCookie(config), token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      secure,
      maxAge: sessionSeconds,
    });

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
      brand: { name: config.brandName },
    };
    return c.json(state);
  });

  app.post('/setup/start', async (c) => {
    limit(limiter, `setup:${c.var.address}`);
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
    signIn(c, createAccount(flow.userId, flow.username, registrationRecord));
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
        control
          .query(
            `INSERT INTO users (id, org_id, username, opaque_record, role, status, created_at)
             VALUES (?, ?, ?, ?, 'admin', 'active', ?)`,
          )
          .run(userId, orgId, username, record, seconds);
        control
          .query('INSERT INTO spaces (id, org_id, owner_user_id) VALUES (?, ?, ?)')
          .run(newId(), orgId, userId);
        control.run("DELETE FROM settings WHERE key = 'setup_token'");
        // Creates the organisation's database; if that fails, there is no account either. If the commit fails after it,
        // an unused folder stays under orgs/: harmless, since the next attempt has a new ID.
        tenants.use(orgId, () => {});
        return createSession(control, userId, now);
      })
      .immediate();

  app.post('/login/start', async (c) => {
    // First, so that an address over its limit uses up nothing of a username.
    limit(limiter, `login:${c.var.address}`);
    const body = await readBody(c, LoginStartRequest);
    const username = normaliseUsername(body.username);
    limit(usernames, username, attemptsPerName);
    const user = control
      .query<User, [string]>('SELECT id, opaque_record, status FROM users WHERE username = ?')
      .get(username);
    // Computed for known usernames too, to keep the two close in time. Not equal: with a record the library takes some
    // microseconds longer.
    const decoy = decoyIdentity(keys, username);
    const userId = user?.id ?? decoy;
    const started = attempt(() =>
      server.startLogin({
        serverSetup: keys.serverSetup,
        userIdentifier: userId,
        // Without a record the library answers just as plausibly, and no finish can succeed.
        registrationRecord: user?.status === 'active' ? user.opaque_record : null,
        startLoginRequest: body.startLoginRequest,
      }),
    );
    if (!started) throw badMessage();
    const { serverLoginState, loginResponse } = started;
    const response: LoginStartResponse = {
      flowId: logins.add({ userId, serverLoginState }),
      loginResponse,
    };
    return c.json(response);
  });

  app.post('/login/finish', async (c) => {
    const { flowId, finishLoginRequest } = await readBody(c, LoginFinishRequest);
    const flow = logins.take(flowId);
    if (!flow) throw flowGone();
    const { userId, serverLoginState } = flow;
    if (!attempt(() => server.finishLogin({ serverLoginState, finishLoginRequest }))) {
      throw new ApiError(401, 'login_failed', 'Username or password is wrong.');
    }
    signIn(c, createSession(control, userId, now));
    return c.body(null, 204);
  });

  app.get('/apps', (c) => {
    const { userId } = requireSession(control, config, c.req.raw, now);
    const answer: ConnectedApps = { apps: connectedApps(control, userId) };
    return c.json(answer);
  });

  app.post('/apps/end', async (c) => {
    const { userId } = requireSession(control, config, c.req.raw, now);
    const app = await readBody(c, AppRef);
    control
      .transaction(() => {
        endApp(control, userId, app, Math.floor(now() / 1000));
        endSessions(control, userId, { config, request: c.req.raw });
      })
      .immediate();
    return c.body(null, 204);
  });

  app.post('/logout', (c) => {
    endSession(control, config, c.req.raw);
    deleteCookie(c, sessionCookie(config), { path: '/', secure });
    return c.body(null, 204);
  });

  return app;
}
