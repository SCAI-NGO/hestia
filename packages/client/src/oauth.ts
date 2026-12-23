// SPDX-License-Identifier: Apache-2.0
import { Discovery, type Scope } from 'hestia-protocol';
import * as oauth from 'oauth4webapi';
import * as v from 'valibot';
import { HestiaError, type Send, shown } from './http.ts';
import type { Locks, TokenStore } from './store.ts';

/** A pending sign-in counts for as long as the server keeps a registration nobody has approved. */
const pendingMs = 15 * 60_000;
/** An unconfirmed registration older than this could expire while the person is still deciding. */
const registrationMs = 10 * 60_000;
/** Renewed this much before its end, so that no token expires on the way. */
const marginMs = 30_000;
/** How long signing out waits for the server at most. */
const signOutMs = 5000;

// What is stored is checked when it is read: an earlier version of the SDK may have written it.
const Registration = v.object({
  clientId: v.string(),
  name: v.string(),
  redirectUri: v.string(),
  scope: v.string(),
  registeredAt: v.number(),
  /** Whether the last person sent to Hestia with it came back signed in. */
  confirmed: v.boolean(),
});
type Registration = v.InferOutput<typeof Registration>;

const PendingSignIns = v.record(
  v.string(),
  v.object({ registration: Registration, verifier: v.string(), startedAt: v.number() }),
);
type PendingSignIns = v.InferOutput<typeof PendingSignIns>;

const Tokens = v.object({
  clientId: v.string(),
  accessToken: v.string(),
  refreshToken: v.string(),
  expiresAt: v.number(),
  /** The same as long as the access lives, another one after signing in anew. */
  session: v.optional(v.string(), ''),
  /** Whose data it is. Empty in what an earlier version has stored. */
  space: v.optional(v.string(), ''),
});
export type Tokens = v.InferOutput<typeof Tokens>;

export interface OAuthOptions {
  readonly server: string;
  readonly app: { readonly name: string; readonly domain: string };
  readonly scopes: readonly Scope[];
  readonly redirectUri: string | undefined;
  readonly store: TokenStore;
  readonly locks: Locks;
  readonly send: Send;
}

/** What the server says about itself. */
interface Server {
  readonly api: string;
  readonly features: readonly string[];
  readonly metadata: oauth.AuthorizationServer;
}

type Entry = 'tokens' | 'pending' | 'registration';

export type SignInResult = 'signed-in' | 'declined' | 'nothing-to-do';

export const signedOut = () =>
  new HestiaError('signed_out', 'You are not connected. Connect again.');

/** Signs in and keeps the access alive. All tabs of the app work on the same store. */
export class OAuth {
  readonly #options: OAuthOptions;
  readonly #place: string;
  readonly #http: { [oauth.customFetch]: Send; [oauth.allowInsecureRequests]: boolean };
  #server: Promise<Server> | undefined;

  constructor(options: OAuthOptions) {
    this.#options = options;
    this.#place = `${options.server}/${options.app.domain}`;
    this.#http = {
      [oauth.customFetch]: options.send,
      // createHestia lets http through for this computer only.
      [oauth.allowInsecureRequests]: options.server.startsWith('http:'),
    };
  }

  /** Asked once, but again after a failure. */
  server(): Promise<Server> {
    this.#server ??= this.#discover().catch((error) => {
      this.#server = undefined;
      throw error;
    });
    return this.#server;
  }

  async #discover(): Promise<Server> {
    const { server, send } = this.#options;
    const answer = await send(`${server}/.well-known/hestia`, { method: 'GET' });
    const discovery = v.safeParse(Discovery, await answer.json().catch(() => undefined));
    if (!answer.ok || !discovery.success) {
      throw new HestiaError('refused', 'There is no Hestia at this address.', answer.status);
    }
    const api = ownAddress(server, discovery.output.api, server);
    const metadata = await attempt('The server does not say how to sign in.', async () => {
      const issuer = new URL(server);
      const options = { ...this.#http, algorithm: 'oauth2' } as const;
      return oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer, options));
    });
    const { authorization_endpoint, token_endpoint, registration_endpoint } = metadata;
    for (const address of [authorization_endpoint, token_endpoint, registration_endpoint]) {
      ownAddress(server, address);
    }
    const { revocation_endpoint } = metadata;
    if (revocation_endpoint !== undefined) ownAddress(server, revocation_endpoint);
    return { api, features: discovery.output.features, metadata };
  }

  async signIn(): Promise<void> {
    const { metadata } = await this.server();
    const registration = await this.#registration(metadata);
    const state = oauth.generateRandomState();
    const verifier = oauth.generateRandomCodeVerifier();
    await this.#change(async () => {
      const pending = recent((await this.#get('pending', PendingSignIns)) ?? {});
      pending[state] = { registration, verifier, startedAt: Date.now() };
      await this.#set('pending', pending);
      // Until the person comes back. Should the server have forgotten the app, nobody does, and the next attempt
      // registers it anew: Hestia's page cannot tell the app.
      await this.#set('registration', { ...registration, confirmed: false });
    });
    const url = new URL(metadata.authorization_endpoint ?? '');
    for (const [name, value] of Object.entries({
      response_type: 'code',
      client_id: registration.clientId,
      redirect_uri: registration.redirectUri,
      scope: registration.scope,
      state,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    })) {
      url.searchParams.set(name, value);
    }
    location.assign(url.href);
  }

  async #registration(metadata: oauth.AuthorizationServer): Promise<Registration> {
    const { app, scopes, redirectUri = location.origin + location.pathname } = this.#options;
    const wanted = { name: app.name, redirectUri, scope: scopes.join(' ') };
    const known = await this.#get('registration', Registration);
    if (
      known &&
      known.name === wanted.name &&
      known.redirectUri === wanted.redirectUri &&
      known.scope === wanted.scope &&
      (known.confirmed || Date.now() - known.registeredAt < registrationMs)
    ) {
      return known;
    }
    const registered = await attempt('The server does not accept this app.', async () =>
      oauth.processDynamicClientRegistrationResponse(
        await oauth.dynamicClientRegistrationRequest(
          metadata,
          {
            client_name: app.name,
            app_domain: app.domain,
            redirect_uris: [redirectUri],
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            scope: wanted.scope,
          },
          this.#http,
        ),
      ),
    );
    return {
      ...wanted,
      clientId: registered.client_id,
      registeredAt: Date.now(),
      confirmed: false,
    };
  }

  async completeSignIn(): Promise<SignInResult> {
    const answer = readAnswer();
    const state = answer?.get('state') ?? '';
    // It may be for another server's instance on this page, which has yet to read it.
    const foreign = answer?.has('iss') && answer.get('iss') !== this.#options.server;
    let putBack = answer && !foreign ? removeAnswer() : undefined;

    // Also without an answer: this clears away sign-ins that were given up.
    const known = await this.#pending(state);
    if (!answer) return 'nothing-to-do';
    if (foreign) {
      if (!known) return 'nothing-to-do';
      putBack = removeAnswer();
    }
    // Before the sign-in is used up: as long as the server cannot be reached, another attempt can still succeed. After
    // a refusal it could not, and the code has no business in the address.
    const server =
      known &&
      (await this.server().catch((error) => {
        if (error instanceof HestiaError && error.code === 'unreachable') putBack?.();
        throw error;
      }));
    // From here on it is gone, whatever happens. Another tab with the same answer may have been faster.
    const started = server && (await this.#pending(state, true));
    if (!started) {
      // A reload, or Back: this answer has done its work already.
      if (await this.tokens()) return 'nothing-to-do';
      throw new HestiaError('refused', 'This sign-in is not known here or too old. Connect again.');
    }

    const { metadata } = server;
    const { registration, verifier } = started;
    const client = { client_id: registration.clientId };
    let callback: URLSearchParams;
    try {
      callback = oauth.validateAuthResponse(metadata, client, answer, state);
    } catch (error) {
      const declined = error instanceof oauth.AuthorizationResponseError;
      if (declined && error.error === 'access_denied') return 'declined';
      throw refusal('The answer to the sign-in is not valid. Connect again.', error);
    }
    const tokens = await attempt('The sign-in did not work. Connect again.', async () =>
      tokensFrom(
        client,
        crypto.randomUUID(),
        await oauth.processAuthorizationCodeResponse(
          metadata,
          client,
          await oauth.authorizationCodeGrantRequest(
            metadata,
            client,
            oauth.None(),
            callback,
            registration.redirectUri,
            verifier,
            this.#http,
          ),
        ),
      ),
    );
    await this.#change(async () => {
      await this.#set('tokens', tokens);
      await this.#set('registration', { ...registration, confirmed: true });
    });
    return 'signed-in';
  }

  /** The sign-in under way with this `state`, which `take` removes. Those that are too old go in any case. */
  #pending(state: string, take = false): Promise<PendingSignIns[string] | undefined> {
    return this.#change(async () => {
      const stored = (await this.#get('pending', PendingSignIns)) ?? {};
      const pending = recent(stored);
      // The state comes from the address, where anyone can write "constructor".
      const found = Object.hasOwn(pending, state) ? pending[state] : undefined;
      if (take) delete pending[state];
      if (Object.keys(pending).length < Object.keys(stored).length) {
        await this.#set('pending', pending);
      }
      return found;
    });
  }

  tokens(): Promise<Tokens | undefined> {
    return this.#get('tokens', Tokens);
  }

  async space(): Promise<string | undefined> {
    const tokens = await this.tokens();
    if (!tokens) return undefined;
    return tokens.space || (await this.renew(tokens)).space;
  }

  async signOut(): Promise<void> {
    const tokens = await this.#change(async () => {
      const tokens = await this.tokens();
      await this.#options.store.delete(this.#key('tokens'));
      return tokens;
    });
    if (!tokens) return;
    // This device is signed out in any case. Without the server, whoever has copied a token could go on using it,
    // until the person removes the app on Hestia's page.
    const patience = new Promise<void>((resolve) => setTimeout(resolve, signOutMs));
    await Promise.race([this.#revoke(tokens).catch(() => {}), patience]);
  }

  async #revoke({ clientId, refreshToken }: Tokens): Promise<void> {
    const { metadata } = await this.server();
    if (!metadata.revocation_endpoint) return;
    const client = { client_id: clientId };
    await oauth.revocationRequest(metadata, client, oauth.None(), refreshToken, this.#http);
  }

  /** Tokens that should be good, renewed if they are about to expire. Throws `signed_out` if there are none. */
  async access(): Promise<Tokens> {
    const tokens = await this.tokens();
    if (!tokens) throw signedOut();
    return tokens.expiresAt - marginMs > Date.now() ? tokens : this.renew(tokens);
  }

  /** Replaces `stale`, once for all tabs: a second use of its refresh token would end the access. */
  async renew(stale: Tokens): Promise<Tokens> {
    const { metadata } = await this.server();
    return this.#options.locks.request(`hestia-refresh:${this.#place}`, async () => {
      const tokens = await this.tokens();
      if (!tokens) throw signedOut();
      // Someone else was faster.
      if (tokens.refreshToken !== stale.refreshToken) return tokens;

      const fresh = await this.#refresh(metadata, tokens);
      return this.#change(async () => {
        const current = await this.tokens();
        // The person may have signed out in the meantime, or in again. That counts for more than our answer.
        if (current?.refreshToken === tokens.refreshToken) {
          if (fresh) {
            await this.#set('tokens', fresh);
            return fresh;
          }
          await this.#options.store.delete(this.#key('tokens'));
        } else if (current) {
          return current;
        }
        throw signedOut();
      });
    });
  }

  /** New tokens, or null if the server says that the access has ended. */
  #refresh(metadata: oauth.AuthorizationServer, tokens: Tokens): Promise<Tokens | null> {
    const client = { client_id: tokens.clientId };
    return attempt('The server did not renew the access.', async () => {
      const answer = await oauth.refreshTokenGrantRequest(
        metadata,
        client,
        oauth.None(),
        tokens.refreshToken,
        this.#http,
      );
      try {
        return tokensFrom(
          client,
          tokens.session,
          await oauth.processRefreshTokenResponse(metadata, client, answer),
        );
      } catch (error) {
        if (error instanceof oauth.ResponseBodyError && error.error === 'invalid_grant')
          return null;
        throw error;
      }
    });
  }

  #key(name: Entry): string {
    return `${name}:${this.#place}`;
  }

  async #get<const S extends v.GenericSchema>(
    name: Entry,
    schema: S,
  ): Promise<v.InferOutput<S> | undefined> {
    const found = v.safeParse(schema, await this.#options.store.get(this.#key(name)));
    return found.success ? found.output : undefined;
  }

  #set(name: Entry, value: unknown): Promise<void> {
    return this.#options.store.set(this.#key(name), value);
  }

  /** For reading and writing the store in one go. Never held during a request, unlike the lock of a renewal. */
  #change<T>(work: () => Promise<T>): Promise<T> {
    return this.#options.locks.request(`hestia-store:${this.#place}`, work) as Promise<T>;
  }
}

/** Those that are not too old yet. */
function recent(pending: PendingSignIns): PendingSignIns {
  const now = Date.now();
  return Object.fromEntries(
    Object.entries(pending).filter(([, { startedAt }]) => now - startedAt < pendingMs),
  );
}

const answerFields = ['code', 'state', 'iss', 'error', 'error_description'];

/**
 * `address` if it is on the server itself; anything else is refused. The page goes there and secrets are sent there, so
 * a hostile server could otherwise run a `javascript:` address in the app's origin, where its keys are.
 */
function ownAddress(server: string, address: unknown, base?: string): string {
  // The metadata is JSON that nobody has checked: it can hold anything, whatever its type says.
  const known = typeof address === 'string' && address !== '' && URL.canParse(address, base);
  const href = known ? new URL(address, base).href : '';
  // Compared as text: a blob: address has the origin of the page inside it, and `origin` leaves out a user name.
  if (!href.startsWith(`${server}/`)) {
    throw new HestiaError('refused', 'The server names an address that is not its own.');
  }
  return href;
}

/** Hestia's answer in this page's address, or null. */
function readAnswer(): URLSearchParams | null {
  const all = new URLSearchParams(location.search);
  if (!all.has('state') || !(all.has('code') || all.has('error'))) return null;
  return new URLSearchParams([...all].filter(([name]) => answerFields.includes(name)));
}

/** Takes the answer out of the address. Returns what puts it back, unless the app has gone elsewhere by then. */
function removeAnswer(): () => void {
  const before = location.href;
  // As text, since URLSearchParams would write the app's own parameters in its own way.
  const rest = location.search
    .slice(1)
    .split('&')
    .filter((part) => !answerFields.includes([...new URLSearchParams(part).keys()][0] ?? ''))
    .join('&');
  const address = location.origin + location.pathname + (rest && `?${rest}`) + location.hash;
  history.replaceState(history.state, '', address);
  const after = location.href;
  return () => {
    if (location.href === after) history.replaceState(history.state, '', before);
  };
}

function tokensFrom(
  client: oauth.Client,
  session: string,
  answer: oauth.TokenEndpointResponse,
): Tokens {
  const { access_token, refresh_token, expires_in, space } = answer;
  if (!refresh_token || expires_in === undefined || typeof space !== 'string' || !space)
    throw new Error('Tokens are missing.');
  return {
    clientId: client.client_id,
    session,
    space,
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: Date.now() + expires_in * 1000,
  };
}

async function attempt<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw refusal(what, error);
  }
}

/** What went wrong, for the app. The library's own error stays behind: it may hold a whole answer with its tokens. */
function refusal(what: string, error: unknown): HestiaError {
  if (error instanceof HestiaError) return error;
  if (error instanceof oauth.ResponseBodyError) {
    const reason = shown(error.error_description);
    return new HestiaError('refused', reason ? `${what} ${reason}` : what, error.status);
  }
  return new HestiaError('refused', what);
}
