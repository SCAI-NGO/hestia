// SPDX-License-Identifier: AGPL-3.0-only

// For tests only: the core's /auth endpoints as the pages see them, with the real OPAQUE library behind them, so that
// a wrong password is wrong for the reason it would be.
import { client, ready, server } from '@serenity-kit/opaque';
import {
  type ApprovalDetails,
  type AuthState,
  type ConnectedApps,
  type Homes,
  type JoinDetails,
  keyStretching,
  type People,
  type ServerState,
  type Storage,
  type Targets,
} from 'hestia-protocol';

await ready;

const userIdentifier = 'synthetic-user';

export class FakeServer {
  account: { readonly username: string; readonly record: string } | null = null;
  signedIn = false;
  reachable = true;
  /** Off: the browser refuses cookies, so nobody stays signed in. */
  keepsCookies = true;
  /** What an app asks for; null once its registration has expired. */
  request: ApprovalDetails | null = null;
  /** The query the approval page has asked with, and the decisions it has sent. */
  asked = '';
  readonly decisions: Record<string, unknown>[] = [];
  apps: ConnectedApps['apps'] = [];
  /** Null for a server without home links. */
  homes: Homes['homes'] | null = [];
  /** Null for a server without the proxy. */
  targets: Targets | null = { apps: [], hasHome: false };
  /** Null for a server that knows nothing of these. */
  storage: Storage | null = null;
  server: ServerState | null = null;
  /** Null for a server without a group, or for someone who is no admin. */
  people: People | null = null;
  /** What the link `secret` is for; null once it is used up. */
  invitation: JoinDetails | null = null;
  readonly secret = 's'.repeat(43);
  /** What was asked for on the page about people, in order. */
  readonly acts: Record<string, unknown>[] = [];
  more: Pick<AuthState, 'deletedFrom' | 'appUrl'> = {};
  brand = 'Synthetic Brand';
  readonly setupToken = 'synthetic-token';
  /** The paths of what was sent, in order; reading the state is not in it. */
  readonly sent: string[] = [];
  readonly #setup = server.createSetup();
  #username = '';
  #loginState = '';
  /** That the password was given a moment ago. */
  #proof: string | null = null;

  readonly fetch = async (path: string, init?: RequestInit): Promise<Response> => {
    if (!this.reachable) throw new TypeError('Failed to fetch');
    if (path === '/auth/state') return Response.json(this.#state());
    if (path === '/auth/apps') {
      if (!this.signedIn) return refuse(401, 'not_signed_in', 'Sign in first.');
      return Response.json({ apps: this.apps });
    }
    if (path === '/auth/storage' || path === '/auth/server') {
      const answer = path === '/auth/storage' ? this.storage : this.server;
      return answer ? Response.json(answer) : refuse(404, 'not_found', 'There is nothing here.');
    }
    if (path.startsWith('/auth/homes')) return this.#homes(path, init);
    if (path.startsWith('/auth/people')) return this.#people(path, init);
    if (path.startsWith('/auth/targets')) return this.#targets(path, init);
    if (path.startsWith('/oauth/')) return this.#approval(path, String(init?.body));
    this.sent.push(path);
    return this.#answer(path, JSON.parse(String(init?.body ?? '{}')));
  };

  /** An account made without the pages. */
  async haveAccount(password: string, username = 'chris'): Promise<void> {
    const { setupToken } = this;
    const post = async (path: string, body: object) =>
      this.fetch(path, { method: 'POST', body: JSON.stringify(body) });
    const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
    const started = await post('/auth/setup/start', { setupToken, username, registrationRequest });
    const { registrationResponse } = (await started.json()) as { registrationResponse: string };
    const { registrationRecord } = client.finishRegistration({
      keyStretching,
      password,
      clientRegistrationState,
      registrationResponse,
    });
    await post('/auth/setup/finish', { flowId: 'flow', registrationRecord });
    this.signedIn = false;
    this.sent.length = 0;
  }

  #approval(path: string, body: string): Response {
    const [endpoint, query = ''] = path.split('?');
    if (endpoint === '/oauth/request') this.asked = query;
    if (!this.signedIn) return refuse(401, 'not_signed_in', 'Sign in first.');
    if (!this.request) {
      return refuse(
        404,
        'unknown_client',
        'This request has expired. Go back to the app and connect again.',
      );
    }
    if (endpoint === '/oauth/request') return Response.json(this.request);
    const decision = JSON.parse(body);
    this.decisions.push(decision);
    if (decision.approve && String(decision.otherOrigins) !== String(this.request.otherOrigins)) {
      return refuse(409, 'request_changed', 'Something has changed since this page was opened.');
    }
    const answer = decision.approve ? 'code=synthetic' : 'error=access_denied';
    return Response.json({ redirect: `${this.request.origin}/?${answer}` });
  }

  #homes(path: string, init?: RequestInit): Response {
    if (!this.homes) return refuse(404, 'not_found', 'There is nothing here.');
    if (!this.signedIn) return refuse(401, 'not_signed_in', 'Sign in first.');
    if (init?.method !== 'POST') return Response.json({ homes: this.homes });
    const { id, name } = JSON.parse(String(init.body));
    if (path.endsWith('/end')) {
      this.homes = this.homes.filter((home) => home.id !== id);
      return new Response(null, { status: 204 });
    }
    this.homes = [...this.homes, { id: name, name, online: false, enrolled: false }];
    return Response.json({ id: name, code: 'hestia-home:1.synthetic' });
  }

  #people(path: string, init?: RequestInit): Response {
    if (!this.signedIn) return refuse(401, 'not_signed_in', 'Sign in first.');
    if (!this.people) return refuse(403, 'not_admin', 'Only an admin can do this.');
    if (init?.method !== 'POST') return Response.json(this.people);
    const { proof, ...body } = JSON.parse(String(init.body));
    if (!path.endsWith('/withdraw') && proof !== this.#proof) {
      return refuse(403, 'not_confirmed', 'Type your password again to confirm this.');
    }
    this.#proof = null;
    this.acts.push({ act: path.replace('/auth/people/', ''), ...body });
    if (/\/(withdraw|change|limit)$/.test(path)) {
      return new Response(null, { status: 204 });
    }
    return Response.json({ link: `https://hestia.example/join#${this.secret}`, expiresAt: 0 });
  }

  #targets(path: string, init?: RequestInit): Response {
    if (!this.targets) return refuse(404, 'not_found', 'There is nothing here.');
    if (!this.signedIn) return refuse(401, 'not_signed_in', 'Sign in first.');
    if (init?.method !== 'POST') return Response.json(this.targets);
    const { domain, origin } = JSON.parse(String(init.body));
    const approves = path.endsWith('/approve');
    this.targets = {
      ...this.targets,
      apps: this.targets.apps.map((app) => {
        if (app.domain !== domain) return app;
        if (origin === '*') return { ...app, any: approves };
        const others = app.targets.filter((target) => target.origin !== origin);
        return { ...app, targets: approves ? [...others, { origin, approved: true }] : others };
      }),
    };
    return new Response(null, { status: 204 });
  }

  #state(): AuthState {
    return {
      needsSetup: this.account === null,
      signedIn: this.signedIn,
      ...(this.signedIn && this.account && { username: this.account.username }),
      ...(this.signedIn && this.people && { managesPeople: true }),
      ...(this.signedIn && this.server && { isAdmin: true }),
      ...(this.signedIn && this.more),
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
      case '/auth/join/look':
      case '/auth/join/start':
        if (body.secret !== this.secret || !this.invitation) {
          return refuse(410, 'invitation_gone', 'This link was used already. Ask for a new one.');
        }
        if (path.endsWith('/look')) return Response.json(this.invitation);
        if (body.username === 'taken') {
          return refuse(409, 'username_taken', 'Someone here has this username. Choose another.');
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
      case '/auth/join/finish':
        this.invitation = null;
        this.account = { username: this.#username, record: body.registrationRecord ?? '' };
        this.signedIn = this.keepsCookies;
        return new Response(null, { status: 204 });
      case '/auth/confirm/finish':
        server.finishLogin({ serverLoginState: this.#loginState, finishLoginRequest });
        this.#proof = 'synthetic-proof';
        return Response.json({ proof: this.#proof });
      case '/auth/setup/finish':
        this.account = { username: this.#username, record: body.registrationRecord ?? '' };
        this.signedIn = this.keepsCookies;
        return new Response(null, { status: 204 });
      case '/auth/password/start':
        return Response.json({
          flowId: 'flow',
          ...server.createRegistrationResponse({
            serverSetup,
            userIdentifier,
            registrationRequest,
          }),
        });
      case '/auth/password/finish':
      case '/auth/storage/delete':
        if (body.proof !== this.#proof) return refuse(403, 'not_confirmed', 'Type it again.');
        this.#proof = null;
        if (path === '/auth/password/finish') {
          this.account = { username: 'chris', record: body.registrationRecord ?? '' };
        } else if (this.storage) {
          const apps = this.storage.apps.filter(({ domain }) => domain !== body.domain);
          this.storage = { ...this.storage, apps };
          this.apps = this.apps.filter(({ domain }) => domain !== body.domain);
        }
        return new Response(null, { status: 204 });
      case '/auth/confirm/start':
      case '/auth/login/start': {
        if (path === '/auth/login/start' && !body.username?.trim())
          return refuse(400, 'bad_username', 'A username has letters.');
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
        this.signedIn = this.keepsCookies;
        return new Response(null, { status: 204 });
      case '/auth/apps/end':
        if (!this.signedIn) return refuse(401, 'not_signed_in', 'Sign in first.');
        this.apps = this.apps.filter(
          ({ origin, domain }) => origin !== body.origin || domain !== body.domain,
        );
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
