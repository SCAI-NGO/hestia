// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import type { MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { isApprovedOrigin } from '../oauth/clients.ts';

// Credentials are never allowed: apps send tokens, and the cookie is for our own pages.
const headers = {
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowHeaders: ['Authorization', 'Content-Type', 'Range', 'Upload-Offset'],
  exposeHeaders: ['WWW-Authenticate', 'Retry-After', 'Content-Range', 'ETag'],
  maxAge: 600,
};

/** For what an app needs before anyone could approve it, and which says nothing about accounts. */
export const openToAll: MiddlewareHandler = cors({ ...headers, origin: '*' });

/** For everything else apps use. Another origin gets no CORS header at all. */
export function openToApproved(control: Database): MiddlewareHandler {
  const open = cors({ ...headers, origin: (origin) => origin });
  return async (c, next) => {
    const origin = c.req.header('Origin');
    if (origin && isApprovedOrigin(control, origin)) return open(c, next);
    await next();
    c.header('Vary', 'Origin', { append: true });
  };
}
