// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import type { Role } from 'hestia-protocol';
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import type { Config } from '../config.ts';
import { ApiError } from '../http/errors.ts';

/**
 * The cookie's name. With `__Host-` browsers take it only over https and from this very host, so that no other service
 * on a neighbouring subdomain can put one of its own in its place.
 */
export const sessionCookie = ({ publicUrl }: Pick<Config, 'publicUrl'>) =>
  publicUrl.protocol === 'https:' ? '__Host-hestia_session' : 'hestia_session';
export const sessionSeconds = 30 * 24 * 60 * 60;

export interface Session {
  readonly userId: string;
  readonly orgId: string;
  readonly spaceId: string;
  readonly role: Role;
  /** When the person was removed, in seconds. From then on they can only read. */
  readonly removedAt: number | null;
}

const hash = (token: string) => createHash('sha256').update(token).digest();

/** Starts a session and returns the cookie's value, which is stored only as a hash. */
export function createSession(control: Database, userId: string, now: () => number): string {
  const token = randomBytes(32).toString('base64url');
  const seconds = Math.floor(now() / 1000);
  control.query('DELETE FROM sessions WHERE expires_at <= ?').run(seconds);
  control
    .query('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(hash(token), userId, seconds, seconds + sessionSeconds);
  return token;
}

/** Who sent the request, by its cookie. `now` is in milliseconds. */
export function readSession(
  control: Database,
  config: Config,
  request: Request,
  now: () => number = Date.now,
): Session | null {
  const token = tokenOf(config, request);
  if (!token) return null;
  return control
    .query<Session, [Uint8Array, number]>(
      `SELECT users.id AS userId, users.org_id AS orgId, spaces.id AS spaceId, role,
         removed_at AS removedAt
       FROM sessions
       JOIN users ON users.id = sessions.user_id
       JOIN spaces ON spaces.owner_user_id = users.id
       WHERE token_hash = ? AND expires_at > ? AND users.status IN ('active', 'removed')`,
    )
    .get(hash(token), Math.floor(now() / 1000));
}

/** The same, but who is not signed in is refused, and who was removed, unless the caller lets them. */
export function requireSession(
  control: Database,
  config: Config,
  request: Request,
  now: () => number,
  { removed = false } = {},
): Session {
  const session = readSession(control, config, request, now);
  if (!session) throw new ApiError(401, 'not_signed_in', 'Sign in first.');
  if (session.removedAt !== null && !removed) throw readOnly();
  return session;
}

export const readOnly = () =>
  new ApiError(403, 'read_only', 'This account was removed. It can only read what it has stored.');

const cookieOptions = ({ publicUrl }: Config) =>
  ({ path: '/', secure: publicUrl.protocol === 'https:' }) as const;

/** Gives the browser its session, instead of any it had. */
export function signInHere(c: Context, control: Database, config: Config, token: string): void {
  endSession(control, config, c.req.raw);
  setCookie(c, sessionCookie(config), token, {
    ...cookieOptions(config),
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: sessionSeconds,
  });
}

export function signOutHere(c: Context, control: Database, config: Config): void {
  endSession(control, config, c.req.raw);
  deleteCookie(c, sessionCookie(config), cookieOptions(config));
}

/**
 * Signs the person out of Hestia in every browser, or in every one but the one that asks. Taking an app's access away
 * is only half of it: a lost device that is still signed in here could let the app in again without the password.
 */
export function endSessions(
  control: Database,
  userId: string,
  kept?: { readonly config: Config; readonly request: Request },
): void {
  const token = kept && tokenOf(kept.config, kept.request);
  control
    .query('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?')
    .run(userId, token ? hash(token) : new Uint8Array());
}

function endSession(control: Database, config: Config, request: Request): void {
  const token = tokenOf(config, request);
  if (token) control.query('DELETE FROM sessions WHERE token_hash = ?').run(hash(token));
}

function tokenOf(config: Config, request: Request): string | null {
  return new Bun.CookieMap(request.headers.get('Cookie') ?? '').get(sessionCookie(config));
}
