// SPDX-License-Identifier: AGPL-3.0-only

// For tests only: the core's /auth endpoints as the pages see them, with the real OPAQUE library behind them, so that
// a wrong password is wrong for the reason it would be.
import { ready, server } from '@serenity-kit/opaque';
import type { AuthState } from 'hestia-protocol';

await ready;

const userIdentifier = 'synthetic-user';

export class FakeServer {
  account: { readonly username: string; readonly record: string } | null = null;
  signedIn = false;
  reachable = true;
  brand = 'Synthetic Brand';
  readonly setupToken = 'synthetic-token';
  /** The paths of what was sent, in order; reading the state is not in it. */
  readonly sent: string[] = [];
  readonly #setup = server.createSetup();
  #username = '';
  #loginState = '';

  readonly fetch = async (path: string, init?: RequestInit): Promise<Response> => {
    if (!this.reachable) throw new TypeError('Failed to fetch');
    if (path === '/auth/state') return Response.json(this.#state());
    this.sent.push(path);
    return this.#answer(path, JSON.parse(String(init?.body ?? '{}')));
  };

  #state(): AuthState {
    return {
      needsSetup: this.account === null,
      signedIn: this.signedIn,
      ...(this.signedIn && this.account && { username: this.account.username }),
      brand: { name: this.brand },
    };
  }

  #answer(path: string, body: Record<string, string>): Response {
    const { registrationRequest = '', startLoginRequest = '', finishLoginRequest = '' } = body;
    const serverSetup = this.#setup;
    switch (path) {
      case '/auth/setup/start':
        if (this.account) return refuse(409, 'already_set_up', 'This server has its account.');
        if (body.setupToken !== this.setupToken) {
          return refuse(403, 'setup_token_wrong', 'This is not the current setup token.');
        }
        this.#username = body.username ?? '';
        return Response.json({
          flowId: 'flow',
          ...server.createRegistrationResponse({
            serverSetup,
            userIdentifier,
            registrationRequest,
          }),
        });
      case '/auth/setup/finish':
        this.account = { username: this.#username, record: body.registrationRecord ?? '' };
        this.signedIn = true;
        return new Response(null, { status: 204 });
      case '/auth/login/start': {
        if (!body.username?.trim()) return refuse(400, 'bad_username', 'A username has letters.');
        const { serverLoginState, loginResponse } = server.startLogin({
          serverSetup,
          userIdentifier,
          registrationRecord: this.account?.record,
          startLoginRequest,
        });
        this.#loginState = serverLoginState;
        return Response.json({ flowId: 'flow', loginResponse });
      }
      case '/auth/login/finish':
        server.finishLogin({ serverLoginState: this.#loginState, finishLoginRequest });
        this.signedIn = true;
        return new Response(null, { status: 204 });
      case '/auth/logout':
        this.signedIn = false;
        return new Response(null, { status: 204 });
      default:
        return refuse(404, 'not_found', 'There is nothing here.');
    }
  }
}

function refuse(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}
