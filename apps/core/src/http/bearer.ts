// SPDX-License-Identifier: AGPL-3.0-only
import { requestBytes, type Scope } from 'hestia-protocol';
import type { MiddlewareHandler } from 'hono';
import type { AppDeps } from '../app.ts';
import { tokenKey } from '../oauth/keys.ts';
import { findGrant, verifyAccessToken } from '../oauth/tokens.ts';
import { ApiError } from './errors.ts';
import { receiveBody } from './request.ts';

/** Whose data a request may touch: from the grant its token names, never from the request itself. */
export interface Access {
  readonly orgId: string;
  readonly userId: string;
  readonly spaceId: string;
  readonly domain: string;
  readonly grantId: string;
  /** When the token ends, in seconds. */
  readonly expiresAt: number;
}

export interface AccessEnv {
  Variables: { access: Access };
}

/** Records are asked for by a POST, since their names would be too long for an address. */
const isReading = ({ method, path }: { method: string; path: string }) =>
  method === 'GET' || method === 'HEAD' || (method === 'POST' && path === '/api/v1/records/get');

/** Makes `requireBearer(scope)`, which lets a request through only with a good token for that scope. */
export function bearer({
  config,
  control,
  now = Date.now,
}: Pick<AppDeps, 'config' | 'control' | 'now'>): (scope: Scope) => MiddlewareHandler<AccessEnv> {
  const key = tokenKey(control);

  return (scope) => async (c, next) => {
    // RFC 6750, section 3: whoever sent no token is told what is needed, but no error.
    const challenge = `Bearer scope="${scope}"`;
    const refuse = (status: 401 | 403, code: string, message: string) =>
      new ApiError(status, code, message, {
        'WWW-Authenticate': `${challenge}, error="${code}", error_description="${message}"`,
      });

    const token = /^Bearer +(\S+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
    if (!token) {
      throw new ApiError(401, 'token_missing', 'This needs an access token.', {
        'WWW-Authenticate': challenge,
      });
    }
    const claims = await verifyAccessToken(key, config.publicUrl.origin, token, now());
    // Looked up each time, so that ending a grant or suspending a person works at once. And everything it allows comes
    // from there: even a forged token could not name another person's data.
    const allowed = () => {
      const grant = claims && findGrant(control, claims.grant);
      if (!grant) {
        throw refuse(401, 'invalid_token', 'The access token is not valid or no longer valid.');
      }
      if (!grant.scopes.split(' ').includes(scope)) {
        throw refuse(403, 'insufficient_scope', 'The access token does not allow this.');
      }
      // Someone who was removed can fetch what is theirs for a while, and do nothing else.
      if (grant.readOnly && !(isReading(c.req) && (scope === 'records' || scope === 'blobs'))) {
        throw refuse(403, 'read_only', 'This account was removed. It can only read.');
      }
      return { ...grant, expiresAt: claims.exp };
    };
    // Before the body, as a stranger's is not even read. And after it: the access may have ended meanwhile, and whoever
    // has a lost device could keep requests in stock for that.
    allowed();
    await receiveBody(c, requestBytes);
    const grant = allowed();
    c.set('access', {
      orgId: grant.orgId,
      userId: grant.userId,
      spaceId: grant.spaceId,
      domain: grant.domain,
      grantId: grant.id,
      expiresAt: grant.expiresAt,
    });
    await next();
  };
}
