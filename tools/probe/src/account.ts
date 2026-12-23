// SPDX-License-Identifier: AGPL-3.0-only

// What a person does in the browser on Hestia's own pages, done here with their password. The server has no other way
// in for this tool, and cannot tell it from a browser.
import { client as opaque, ready } from '@serenity-kit/opaque';
import {
  type AppRef,
  ApprovalDetails,
  ApproveResponse,
  ConfirmResponse,
  ConnectedApps,
  keyStretching,
  LoginStartResponse,
  SetupStartResponse,
} from 'hestia-protocol';
import { normalised } from '../../../apps/core/web/src/opaque.ts';
import { type Connection, Problem, parse } from './connection.ts';

export interface Credentials {
  readonly username: string;
  readonly password: string;
}

export class Account {
  readonly #connection: Connection;
  readonly #cookie: string;

  private constructor(connection: Connection, cookie: string) {
    this.#connection = connection;
    this.#cookie = cookie;
  }

  /** Claims a new server, as the setup page does. */
  static async create(connection: Connection, setupToken: string, given: Credentials) {
    await ready;
    const { username } = given;
    const password = normalised(given.password);
    // The page asks for it too; the server never sees the password and cannot.
    if ([...password].length < 12) throw new Problem('The password needs at least 12 characters.');
    const headers = { Origin: connection.origin };
    const { registrationRequest, clientRegistrationState } = opaque.startRegistration({ password });
    const { flowId, registrationResponse } = await connection.read(
      SetupStartResponse,
      '/auth/setup/start',
      { method: 'POST', headers, body: { setupToken, username, registrationRequest } },
    );
    const { registrationRecord } = opaque.finishRegistration({
      password,
      clientRegistrationState,
      registrationResponse,
      keyStretching,
    });
    const answer = await connection.ask('/auth/setup/finish', {
      method: 'POST',
      headers,
      body: { flowId, registrationRecord },
    });
    return new Account(connection, cookieOf(answer));
  }

  static async signIn(connection: Connection, given: Credentials): Promise<Account> {
    await ready;
    const { username } = given;
    const headers = { Origin: connection.origin };
    const answer = await prove(connection, '/auth/login', headers, { username }, given.password);
    return new Account(connection, cookieOf(answer));
  }

  /** Allows the request an app sends a person to Hestia with. Returns where the browser would go next. */
  async approve(authorizeUrl: string): Promise<URL> {
    const { search, searchParams } = new URL(authorizeUrl);
    const headers = this.#headers;
    const shown = await this.#connection.read(ApprovalDetails, `/oauth/request${search}`, {
      headers,
    });
    const { redirect } = await this.#connection.read(ApproveResponse, '/oauth/approve', {
      method: 'POST',
      headers,
      body: {
        ...Object.fromEntries(searchParams),
        approve: true,
        otherOrigins: shown.otherOrigins,
      },
    });
    return new URL(redirect);
  }

  async apps(): Promise<ConnectedApps['apps']> {
    const headers = this.#headers;
    return (await this.#connection.read(ConnectedApps, '/auth/apps', { headers })).apps;
  }

  async removeApp(app: AppRef): Promise<void> {
    await this.#connection.ask('/auth/apps/end', {
      method: 'POST',
      headers: this.#headers,
      body: app,
    });
  }

  /** Any other of the pages' calls. `body` makes it a POST. */
  ask(path: string, body?: unknown): Promise<Response> {
    const headers = this.#headers;
    return this.#connection.ask(path, body ? { method: 'POST', headers, body } : { headers });
  }

  /** The password once more, as the page about people asks for it. Returns the proof for one action. */
  async confirm(given: Credentials): Promise<string> {
    const headers = this.#headers;
    const answer = await prove(this.#connection, '/auth/confirm', headers, {}, given.password);
    return parse(ConfirmResponse, answer, 'confirming').then(({ proof }) => proof);
  }

  async signOut(): Promise<void> {
    await this.#connection.ask('/auth/logout', { method: 'POST', headers: this.#headers });
  }

  /** Whether the server still takes this sign-in. */
  async signedIn(): Promise<boolean> {
    const answer = await this.#connection.fetch('/auth/apps', { headers: this.#headers });
    return answer.status === 200;
  }

  get #headers() {
    return { Origin: this.#connection.origin, Cookie: this.#cookie };
  }
}

/** Shows the server that somebody knows the password, and returns its last answer. */
async function prove(
  connection: Connection,
  path: string,
  headers: Record<string, string>,
  about: object,
  typed: string,
): Promise<Response> {
  const password = normalised(typed);
  const { startLoginRequest, clientLoginState } = opaque.startLogin({ password });
  const { flowId, loginResponse } = await connection.read(LoginStartResponse, `${path}/start`, {
    method: 'POST',
    headers,
    body: { ...about, startLoginRequest },
  });
  const finished = opaque.finishLogin({ password, clientLoginState, loginResponse, keyStretching });
  if (!finished) throw new Problem('Username or password is wrong.');
  const { finishLoginRequest } = finished;
  const body = { flowId, finishLoginRequest };
  return connection.ask(`${path}/finish`, { method: 'POST', headers, body });
}

function cookieOf(answer: Response): string {
  const cookie = answer.headers.get('Set-Cookie')?.split(';', 1)[0];
  if (!cookie) throw new Error('signing in gave no cookie');
  return cookie;
}
