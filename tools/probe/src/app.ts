// SPDX-License-Identifier: AGPL-3.0-only

// An app as the server sees one: registered, approved, with tokens. It speaks the protocol directly, so that a check
// can also send what the client library would never let through.
import { createHash, randomBytes } from 'node:crypto';
import { RegistrationResponse, type Scope, TokenResponse } from 'hestia-protocol';
import type { Account } from './account.ts';
import { type Call, type Connection, parse } from './connection.ts';

/** Nobody can ever have an address under .invalid (RFC 2606), so no page can call Hestia in this tool's name. */
export const origin = 'https://hestia-probe.invalid';
/** What the checks need. Those for the proxy and the home link ask for these two themselves. */
export const scopes: readonly Scope[] = ['records', 'blobs'];
const redirectUri = `${origin}/`;

/** What it takes to come back later without a password. */
export interface Kept {
  readonly clientId: string;
  readonly refreshToken: string;
}

export class App {
  readonly #connection: Connection;
  readonly #clientId: string;
  /** Called with every new refresh token, before anything else happens: the old one is used up. */
  readonly #keep: (kept: Kept) => void;
  #tokens: TokenResponse | undefined;
  #refreshToken: string;
  #expiresAt = 0;
  #renewal: Promise<boolean> | undefined;

  private constructor(connection: Connection, kept: Kept, keep: (kept: Kept) => void) {
    this.#connection = connection;
    this.#clientId = kept.clientId;
    this.#refreshToken = kept.refreshToken;
    this.#keep = keep;
  }

  /** The whole way an app and a person go together. */
  static async connect(
    connection: Connection,
    account: Account,
    domain: string,
    keep: (kept: Kept) => void = () => {},
    rights = scopes,
  ): Promise<App> {
    const scope = rights.join(' ');
    const { client_id } = await connection.read(RegistrationResponse, '/oauth/register', {
      method: 'POST',
      headers: { Origin: origin },
      body: {
        client_name: 'Hestia probe',
        app_domain: domain,
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        scope,
      },
    });
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(16).toString('base64url');
    const authorize = new URL('/oauth/authorize', connection.origin);
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: redirectUri,
      scope,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    const { searchParams } = await account.approve(authorize.href);
    if (searchParams.get('state') !== state || searchParams.get('iss') !== connection.origin) {
      throw new Error('the approval answers another request');
    }
    const app = new App(connection, { clientId: client_id, refreshToken: '' }, keep);
    await app.#fetchTokens({
      grant_type: 'authorization_code',
      code: searchParams.get('code') ?? '',
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    return app;
  }

  static async resume(connection: Connection, kept: Kept, keep: (kept: Kept) => void) {
    const app = new App(connection, kept, keep);
    await app.renew();
    return app;
  }

  /** The headers of a request to the API. */
  async headers(): Promise<Record<string, string>> {
    if (Date.now() > this.#expiresAt) await this.renew();
    return { Origin: origin, Authorization: `Bearer ${this.#tokens?.access_token}` };
  }

  async fetch(path: string, call: Call = {}): Promise<Response> {
    return this.#connection.fetch(`/api/v1${path}`, await this.#with(call));
  }

  async ask(path: string, call: Call = {}, expected?: readonly number[]): Promise<Response> {
    return this.#connection.ask(`/api/v1${path}`, await this.#with(call), expected);
  }

  async #with(call: Call): Promise<Call> {
    return { ...call, headers: { ...call.headers, ...(await this.headers()) } };
  }

  /**
   * Whether a new refresh token came with it, as it must. Several at once share one renewal: a refresh token works once.
   */
  renew(): Promise<boolean> {
    this.#renewal ??= this.#fetchTokens({
      grant_type: 'refresh_token',
      refresh_token: this.#refreshToken,
    }).finally(() => {
      this.#renewal = undefined;
    });
    return this.#renewal;
  }

  async #fetchTokens(grant: Record<string, string>): Promise<boolean> {
    const before = this.#refreshToken;
    const answer = await this.#form('/oauth/token', grant);
    const tokens = await parse(TokenResponse, answer, '/oauth/token');
    this.#tokens = tokens;
    this.#refreshToken = tokens.refresh_token;
    this.#expiresAt = Date.now() + (tokens.expires_in - 30) * 1000;
    this.#keep({ clientId: this.#clientId, refreshToken: tokens.refresh_token });
    return tokens.refresh_token !== before;
  }

  /** Ends the access, as an app does when a person disconnects it. */
  async disconnect(): Promise<void> {
    await this.#form('/oauth/revoke', { token: this.#refreshToken });
  }

  #form(path: string, fields: Record<string, string>): Promise<Response> {
    return this.#connection.ask(path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.#clientId, ...fields }).toString(),
    });
  }
}
