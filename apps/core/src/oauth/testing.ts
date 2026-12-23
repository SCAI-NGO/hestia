// SPDX-License-Identifier: AGPL-3.0-only

// For tests only: an app in a browser that connects to a TestServer.
import { createHash, randomBytes } from 'node:crypto';
import {
  ApprovalDetails,
  ApproveResponse,
  RegistrationResponse,
  TokenResponse,
} from 'hestia-protocol';
import * as v from 'valibot';
import { cookieFrom, type TestServer } from '../testing.ts';

export const appOrigin = 'https://notes.example';

/** What an app sends to register, with `changes` over the defaults. */
export function metadata(changes: Record<string, unknown> = {}) {
  return {
    client_name: 'Notes',
    app_domain: 'example.notes',
    redirect_uris: [`${appOrigin}/`],
    token_endpoint_auth_method: 'none',
    scope: 'records',
    ...changes,
  };
}

/** The claims or the header of a token, unchecked. */
export function decode(token: string, part: 0 | 1 = 1): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[part] ?? '', 'base64url').toString());
}

export class TestApp {
  readonly server: TestServer;
  readonly origin: string;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly scope: string;
  readonly verifier = randomBytes(32).toString('base64url');

  private constructor(server: TestServer, origin: string, clientId: string, scope: string) {
    this.scope = scope;
    this.server = server;
    this.origin = origin;
    this.redirectUri = `${origin}/`;
    this.clientId = clientId;
  }

  static async register(
    server: TestServer,
    origin = appOrigin,
    domain = 'example.notes',
    scope = 'records',
  ) {
    const body = metadata({ app_domain: domain, redirect_uris: [`${origin}/`], scope });
    const response = await server.post('/oauth/register', body, { Origin: origin });
    const { client_id } = v.parse(RegistrationResponse, await response.json());
    return new TestApp(server, origin, client_id, scope);
  }

  /** The parameters the app sends the person to Hestia with. */
  request(changes: Record<string, string> = {}): Record<string, string> {
    return {
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: this.scope,
      state: 'state-1',
      code_challenge: createHash('sha256').update(this.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...changes,
    };
  }

  /** What the approval page sends when the person has decided, with the other origins it has shown them. */
  async decide(
    cookie: string,
    approve = true,
    changes: Record<string, string> = {},
    shown?: string[],
  ) {
    const request = this.request(changes);
    const body = { ...request, approve, otherOrigins: shown ?? (await this.otherOrigins(cookie)) };
    return this.server.post('/oauth/approve', body, { Cookie: cookie });
  }

  /** What the approval page warns about; nothing if the request is not good. */
  async otherOrigins(cookie: string): Promise<string[]> {
    const query = new URLSearchParams(this.request());
    const response = await this.server.get(`/oauth/request?${query}`, { Cookie: cookie });
    const details = v.safeParse(ApprovalDetails, await response.json());
    return details.success ? details.output.otherOrigins : [];
  }

  /** Approves and returns the code. */
  async code(cookie: string): Promise<string> {
    const { redirect } = v.parse(ApproveResponse, await (await this.decide(cookie)).json());
    return new URL(redirect).searchParams.get('code') ?? '';
  }

  token(form: Record<string, string>) {
    return this.server.postRaw('/oauth/token', new URLSearchParams(form).toString(), {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: this.origin,
    });
  }

  exchange(code: string, changes: Record<string, string> = {}) {
    return this.token({
      grant_type: 'authorization_code',
      client_id: this.clientId,
      code,
      redirect_uri: this.redirectUri,
      code_verifier: this.verifier,
      ...changes,
    });
  }

  refresh(refreshToken: string, changes: Record<string, string> = {}) {
    return this.token({
      grant_type: 'refresh_token',
      client_id: this.clientId,
      refresh_token: refreshToken,
      ...changes,
    });
  }

  /** From approval to tokens. */
  async connect(cookie: string): Promise<TokenResponse> {
    return tokensOf(await this.exchange(await this.code(cookie)));
  }
}

export async function tokensOf(response: Response): Promise<TokenResponse> {
  return v.parse(TokenResponse, await response.json());
}

/** The account, and the cookie that goes with it. */
export async function signedIn(server: TestServer): Promise<string> {
  return cookieFrom(await server.setUp());
}
