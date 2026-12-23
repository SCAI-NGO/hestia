// SPDX-License-Identifier: AGPL-3.0-only
import type { Scope } from 'hestia-protocol';
import type { MiddlewareHandler } from 'hono';
import type { AppDeps } from '../app.ts';
import { signingKey } from '../oauth/keys.ts';
import { findGrant, verifyAccessToken } from '../oauth/tokens.ts';
import { ApiError } from './errors.ts';

/** Whose data a request may touch: from its token, never from the request itself. */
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

/** Makes `requireBearer(scope)`, which lets a request through only with a good token for that scope. */
export function bearer({
  config,
  control,
  now = Date.now,
}: Pick<AppDeps, 'config' | 'control' | 'now'>): (scope: Scope) => MiddlewareHandler<AccessEnv> {
  const key = signingKey(control);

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
    // Looked up each time, so that ending a grant or suspending a person works at once.
    if (!claims || !findGrant(control, claims.grant)) {
      throw refuse(401, 'invalid_token', 'The access token is not valid or no longer valid.');
    }
    if (!claims.scope.split(' ').includes(scope)) {
      throw refuse(403, 'insufficient_scope', 'The access token does not allow this.');
    }
    c.set('access', {
      orgId: claims.org,
      userId: claims.sub,
      spaceId: claims.space,
      domain: claims.domain,
      grantId: claims.grant,
      expiresAt: claims.exp,
    });
    await next();
  };
}
