// SPDX-License-Identifier: AGPL-3.0-only
import type { MiddlewareHandler } from 'hono';
import { ApiError } from './errors.ts';

const headers = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

/** Puts the security headers on every answer, errors included. */
export function securityHeaders(publicUrl: URL): MiddlewareHandler {
  // For half a year. Without includeSubDomains: other services may live there, and this is not ours to decide.
  const all =
    publicUrl.protocol === 'https:'
      ? { ...headers, 'Strict-Transport-Security': 'max-age=15552000' }
      : headers;
  return async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(all)) c.header(name, value);
  };
}

/** Keeps what a person has stored out of the browser's cache, which outlives a sign-out. */
export const notStored: MiddlewareHandler = async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
};

/**
 * Refuses changes that do not come from our own pages. Browsers name the origin on every POST, so a missing one is
 * refused too.
 */
export function sameOrigin(publicUrl: URL): MiddlewareHandler {
  return async (c, next) => {
    const reads = c.req.method === 'GET' || c.req.method === 'HEAD';
    if (!reads && c.req.header('Origin') !== publicUrl.origin) {
      throw new ApiError(403, 'wrong_origin', `Open this page at ${publicUrl.origin}.`);
    }
    await next();
  };
}
