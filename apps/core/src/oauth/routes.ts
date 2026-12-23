// SPDX-License-Identifier: AGPL-3.0-only
import {
  type ApprovalDetails,
  ApproveRequest,
  type ApproveResponse,
  AuthorizationRequest,
  blobPartBytes,
  type Discovery,
  limits,
  type TokenResponse,
} from 'hestia-protocol';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import type { AppDeps, AppEnv } from '../app.ts';
import { requireSession } from '../auth/sessions.ts';
import type { Config } from '../config.ts';
import { ApiError, OAuthError, readBody } from '../http/errors.ts';
import type { Limiter } from '../http/limiter.ts';
import {
  findClient,
  grantTypes,
  offeredScopes,
  otherOrigins,
  parseScopes,
  registerClient,
} from './clients.ts';
import { approve, redeemCode } from './codes.ts';
import { spaceNames, tokenKey } from './keys.ts';
import {
  accessTokenSeconds,
  revokeRefreshToken,
  rotateRefreshToken,
  signAccessToken,
} from './tokens.ts';

const registrationsPerMinute = 10;

/** What an app reads to find its way, under `/.well-known`. */
export function discoveryRoutes({
  version,
  publicUrl,
  maxBlobBytes,
  homeLink,
  proxy,
  group,
}: Config): Hono<AppEnv> {
  const issuer = publicUrl.origin;
  const app = new Hono<AppEnv>();
  app.get('/hestia', (c) => {
    const discovery: Discovery = {
      service: 'hestia',
      version,
      mode: group ? 'pro' : 'easy',
      api: '/api/v1',
      limits: { ...limits, blobBytes: maxBlobBytes, blobPartBytes },
      features: ['records', 'blobs', ...(proxy ? ['proxy'] : []), ...(homeLink ? ['link'] : [])],
    };
    return c.json(discovery);
  });
  app.get('/oauth-authorization-server', (c) =>
    c.json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: offeredScopes,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: grantTypes,
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    }),
  );
  return app;
}

/** Registering, approving and connecting apps, under `/oauth`. The approval page itself is one of the pages. */
export function oauthRoutes(
  { config, control, now }: Required<Pick<AppDeps, 'config' | 'control' | 'now'>>,
  limiter: Limiter,
): Hono<AppEnv> {
  const issuer = config.publicUrl.origin;
  const key = tokenKey(control);
  const spaceName = spaceNames(control);

  const signedIn = (c: Context) =>
    requireSession(control, config, c.req.raw, now, { removed: true });

  // Its errors are for the person, on our own page. Never a redirect: the address might be an attacker's.
  const checkRequest = (request: AuthorizationRequest) => {
    const client = findClient(control, request.client_id, now);
    if (!client) {
      throw new ApiError(
        404,
        'unknown_client',
        'This request has expired. Go back to the app and connect again.',
      );
    }
    if (request.redirect_uri !== client.redirectUri) {
      throw new ApiError(
        400,
        'redirect_mismatch',
        'The app wants the answer sent to an address it has not registered.',
      );
    }
    const scopes = parseScopes(request.scope, client.scopes);
    if (!scopes) {
      throw new ApiError(
        400,
        'scope_not_allowed',
        'The app asks for rights it has not registered for.',
      );
    }
    return { client, scopes };
  };

  const limitBody = (error: ApiError) =>
    bodyLimit({
      maxSize: 16 * 1024,
      onError: () => {
        throw error;
      },
    });
  const tooLarge = 'The request is too large.';

  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/approve', limitBody(new ApiError(413, 'too_large', tooLarge)));
  for (const path of ['/register', '/token', '/revoke']) {
    app.use(path, limitBody(new OAuthError(413, 'invalid_request', tooLarge)));
  }

  app.post('/register', async (c) => {
    if (!limiter.allow(`register:${c.var.address}`, registrationsPerMinute)) {
      throw new OAuthError(
        429,
        'temporarily_unavailable',
        'Too many registrations. Wait a minute.',
        { 'Retry-After': '60' },
      );
    }
    const body: unknown = await c.req.json().catch(() => undefined);
    return c.json(registerClient(control, body, c.req.header('Origin'), now), 201);
  });

  app.get('/request', (c) => {
    const { userId } = signedIn(c);
    const query = v.safeParse(
      AuthorizationRequest,
      eachOnce(new URL(c.req.url).searchParams) ?? {},
    );
    if (!query.success) {
      throw new ApiError(400, 'bad_request', 'The request does not have the expected form.');
    }
    const { client, scopes } = checkRequest(query.output);
    const details: ApprovalDetails = {
      appName: client.name,
      origin: client.origin,
      domain: client.domain,
      scopes,
      otherOrigins: otherOrigins(control, client, userId),
    };
    return c.json(details);
  });

  app.post('/approve', async (c) => {
    signedIn(c);
    const request = await readBody(c, ApproveRequest);
    // Again, since a body can take its time, and the sign-in may have been ended meanwhile.
    const session = signedIn(c);
    const { client, scopes } = checkRequest(request);
    const redirect = new URL(client.redirectUri);
    if (request.approve) {
      const { code_challenge: challenge, otherOrigins: shown } = request;
      const code = approve(control, client, session, { scopes, challenge, shown }, now);
      redirect.searchParams.set('code', code);
    } else {
      redirect.searchParams.set('error', 'access_denied');
    }
    redirect.searchParams.set('state', request.state);
    // RFC 9207: tells an app that uses several servers which one has answered.
    redirect.searchParams.set('iss', issuer);
    const response: ApproveResponse = { redirect: redirect.href };
    return c.json(response);
  });

  app.post('/token', async (c) => {
    const field = await readForm(c);
    const grantType = field('grant_type');
    if (!grantTypes.includes(grantType)) {
      throw new OAuthError(400, 'unsupported_grant_type', `Use ${grantTypes.join(' or ')}.`);
    }
    const clientId = field('client_id');
    const issued =
      grantType === 'authorization_code'
        ? redeemCode(
            control,
            {
              code: field('code'),
              clientId,
              redirectUri: field('redirect_uri'),
              verifier: field('code_verifier'),
            },
            now,
          )
        : rotateRefreshToken(control, { token: field('refresh_token'), clientId }, now);
    // One answer for every reason, so that it helps nobody who guesses.
    if (!issued) {
      throw new OAuthError(400, 'invalid_grant', 'This access has ended or was never given.');
    }
    const { grant, refreshToken } = issued;
    const response: TokenResponse = {
      access_token: await signAccessToken(key, issuer, grant, now()),
      token_type: 'Bearer',
      expires_in: accessTokenSeconds,
      refresh_token: refreshToken,
      scope: grant.scopes,
      space: spaceName(grant),
    };
    return c.json(response);
  });

  // RFC 7009. The answer is the same whatever the token was: whoever holds it learns nothing by asking.
  app.post('/revoke', async (c) => {
    const field = await readForm(c);
    const presented = { token: field('token'), clientId: field('client_id') };
    revokeRefreshToken(control, presented, Math.floor(now() / 1000));
    return c.body(null, 200);
  });

  return app;
}

/** The parameters as an object, or null if one comes twice: OAuth forbids it, and readers would differ on which counts. */
function eachOnce(params: URLSearchParams): Record<string, string> | null {
  const names = [...params.keys()];
  return new Set(names).size === names.length ? Object.fromEntries(params) : null;
}

/** Reads the form of a token request and returns how to get a field of it, which must be there. */
async function readForm(c: Context): Promise<(name: string) => string> {
  const type = c.req.header('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  const form =
    type === 'application/x-www-form-urlencoded'
      ? eachOnce(new URLSearchParams(await c.req.text()))
      : null;
  if (!form) {
    throw new OAuthError(400, 'invalid_request', 'Send a form that has each field once.');
  }
  return (name) => {
    const value = form[name];
    if (!value) throw new OAuthError(400, 'invalid_request', `${name} is missing.`);
    return value;
  };
}
