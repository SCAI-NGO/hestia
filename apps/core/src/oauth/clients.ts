// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import type { RegistrationResponse, Scope } from 'hestia-protocol';
import * as v from 'valibot';
import { newId } from '../db/migrate.ts';
import { OAuthError } from '../http/errors.ts';

/** The scopes there is something behind; the others follow with their features. */
export const offeredScopes: readonly Scope[] = ['records', 'blobs', 'link'];
/** For an app that does not say. Reaching into someone's home is never meant by accident. */
const defaultScope = 'records blobs';
export const grantTypes = ['authorization_code', 'refresh_token'];

const pendingSeconds = 15 * 60;
const maxPending = 10_000;

export interface Client {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly origin: string;
  readonly redirectUri: string;
  readonly scopes: readonly Scope[];
}

/** The scopes named in `text`, each once, or null unless there is at least one and all are in `allowed`. */
export function parseScopes(text: string, allowed: readonly Scope[]): Scope[] | null {
  const names = text.split(' ').filter(Boolean);
  const scopes = allowed.filter((scope) => names.includes(scope));
  const known = names.every((name) => scopes.some((scope) => scope === name));
  return known && scopes.length > 0 ? scopes : null;
}

// Invisible characters could hide or turn round what the approval page shows.
const unprintable = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u;
// These may stand in a name, as joiners do in emoji and in Persian, but not be all of it. U+2800 is an empty Braille
// cell, which counts as a symbol.
const unseen = /[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{M}\p{Z}\u2800]/gu;
const isAppName = (name: string) =>
  [...name].length <= 60 && !unprintable.test(name) && name.replace(unseen, '') !== '';

const Metadata = v.object({
  client_name: v.pipe(v.string(), v.trim(), v.check(isAppName)),
  app_domain: v.pipe(v.string(), v.maxLength(100), v.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)),
  // Without a secret there is nothing to authenticate with. Unnamed counts as none, and the answer says so.
  token_endpoint_auth_method: v.optional(v.literal('none')),
  grant_types: v.optional(
    v.pipe(v.array(v.picklist(grantTypes)), v.includes('authorization_code')),
  ),
  response_types: v.optional(v.pipe(v.array(v.literal('code')), v.minLength(1))),
  scope: v.optional(v.string(), defaultScope),
});

const metadataProblems: Record<string, string> = {
  client_name:
    'client_name must have 1 to 60 characters, a visible one among them and no control characters.',
  app_domain: 'app_domain must be like "example.notes": lower case, digits, hyphens and dots.',
  token_endpoint_auth_method: 'token_endpoint_auth_method must be "none".',
  grant_types: 'grant_types must be authorization_code, with refresh_token if you like.',
  response_types: 'response_types must be "code".',
};

/**
 * Registers an app as RFC 7591 describes, without any rights until someone approves it. `callerOrigin` is what the
 * browser says the request comes from.
 */
export function registerClient(
  control: Database,
  body: unknown,
  callerOrigin: string | undefined,
  now: () => number,
): RegistrationResponse {
  const parsed = v.safeParse(Metadata, body);
  if (!parsed.success) {
    const field = v.getDotPath(parsed.issues[0])?.split('.')[0] ?? '';
    throw new OAuthError(
      400,
      'invalid_client_metadata',
      metadataProblems[field] ?? 'The registration must be a JSON object.',
    );
  }
  const { client_name, app_domain, scope } = parsed.output;
  const scopes = parseScopes(scope, offeredScopes);
  if (!scopes) {
    throw new OAuthError(
      400,
      'invalid_client_metadata',
      `scope may only name: ${offeredScopes.join(', ')}.`,
    );
  }
  const { redirectUri, origin } = redirectAddress(body);
  if (callerOrigin !== undefined && callerOrigin !== origin) {
    throw new OAuthError(
      400,
      'invalid_redirect_uri',
      'The redirect address must have the origin the app runs on.',
    );
  }

  const id = newId();
  const seconds = Math.floor(now() / 1000);
  control
    .query('DELETE FROM clients WHERE approved_at IS NULL AND created_at <= ?')
    .run(seconds - pendingSeconds);
  const pending = control
    .query<{ n: number }, []>('SELECT count(*) AS n FROM clients WHERE approved_at IS NULL')
    .get();
  if ((pending?.n ?? 0) >= maxPending) {
    throw new OAuthError(
      429,
      'temporarily_unavailable',
      'Too many apps are waiting for approval. Try again later.',
      { 'Retry-After': '60' },
    );
  }
  control
    .query(
      `INSERT INTO clients (id, name, domain, origin, redirect_uri, scopes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, client_name, app_domain, origin, redirectUri, scopes.join(' '), seconds);
  return {
    client_id: id,
    client_id_issued_at: seconds,
    client_name,
    app_domain,
    redirect_uris: [redirectUri],
    token_endpoint_auth_method: 'none',
    grant_types: grantTypes,
    response_types: ['code'],
    scope: scopes.join(' '),
  };
}

const RedirectUris = v.object({
  redirect_uris: v.strictTuple([v.pipe(v.string(), v.maxLength(2000))]),
});

// Printable ASCII without the backslash, and exactly two slashes: what every parser reads alike.
const plainAddress = /^https?:\/\/(?!\/)[!-[\]-~]+$/i;
/** What our answer adds to the address. */
const answerFields = ['code', 'state', 'error', 'error_description', 'iss'];

function redirectAddress(body: unknown): { redirectUri: string; origin: string } {
  const refuse = (message: string) => new OAuthError(400, 'invalid_redirect_uri', message);
  const parsed = v.safeParse(RedirectUris, body);
  const redirectUri = parsed.success ? parsed.output.redirect_uris[0] : '';
  const url = plainAddress.test(redirectUri) ? URL.parse(redirectUri) : null;
  const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
  const secure = url?.protocol === 'https:' || local;
  // Looked for in the text, since a bare "#" leaves `hash` empty.
  if (!url || !secure || redirectUri.includes('#') || url.username || url.password) {
    throw refuse(
      'redirect_uris must hold exactly one address with https:// (http:// only for localhost and 127.0.0.1), in plain ASCII, without a fragment.',
    );
  }
  if (answerFields.some((name) => url.searchParams.has(name))) {
    throw refuse(`The query of the redirect address must not have ${answerFields.join(', ')}.`);
  }
  return { redirectUri, origin: url.origin };
}

/** The app with this ID, unless its registration has expired. */
export function findClient(control: Database, id: string, now: () => number): Client | null {
  const row = control
    .query<Omit<Client, 'scopes'> & { scopes: string }, [string, number]>(
      `SELECT id, name, domain, origin, redirect_uri AS redirectUri, scopes FROM clients
       WHERE id = ? AND (approved_at IS NOT NULL OR created_at > ?)`,
    )
    .get(id, Math.floor(now() / 1000) - pendingSeconds);
  return row && { ...row, scopes: row.scopes.split(' ') as Scope[] };
}

/** Whether anyone has ever let an app at this origin in. See docs/adr/0017 for why ended access counts. */
export function isApprovedOrigin(control: Database, origin: string): boolean {
  return (
    control
      .query('SELECT 1 FROM clients WHERE origin = ? AND approved_at IS NOT NULL LIMIT 1')
      .get(origin) !== null
  );
}

/**
 * The other origins this person has ever let into the app's domain. Ended ones count: what they stored is still
 * there for the next app to read.
 */
export function otherOrigins(control: Database, client: Client, userId: string): string[] {
  return control
    .query<{ origin: string }, [string, string, string]>(
      `SELECT DISTINCT origin FROM clients JOIN grants ON grants.client_id = clients.id
       WHERE grants.user_id = ? AND grants.domain = ? AND origin <> ? ORDER BY origin`,
    )
    .all(userId, client.domain, client.origin)
    .map(({ origin }) => origin);
}
