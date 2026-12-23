// SPDX-License-Identifier: AGPL-3.0-only
import {
  ConfirmResponse,
  type JoinStartRequest,
  keyStretching,
  type LoginFinishRequest,
  type LoginStartRequest,
  LoginStartResponse,
  type SetupFinishRequest,
  type SetupStartRequest,
  SetupStartResponse,
} from 'hestia-protocol';
// The browser's half of OPAQUE: the password never leaves this file, not even hashed.
// Not the whole of hestia-ui: tools/probe uses this file, too, and has no pages.
import { Failure, post } from 'hestia-ui/request';
import * as v from 'valibot';

/** Loads the library, half a megabyte of WebAssembly, apart from the page. The forms call it early, to have it ready. */
export async function loadOpaque() {
  const { client, ready } = await import('@serenity-kit/opaque');
  await ready;
  return client;
}

/**
 * The password as OpaqueString (RFC 8265) maps it, so that it is the same from every keyboard: accents composed, and
 * every kind of space a plain one. Changing this would lock people out: see docs/adr/0018.
 */
export function normalised(password: string): string {
  return password.replace(/\p{Zs}/gu, ' ').normalize('NFC');
}

/** Has a new password registered under `path`. `about` goes along with the first request, `proof` with the last. */
async function register(
  path: string,
  about: object,
  typed: string,
  proof?: { proof: string },
): Promise<void> {
  const password = normalised(typed);
  const client = await loadOpaque();
  const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
  const started = await post(`${path}/start`, { ...about, registrationRequest });
  const { flowId, registrationResponse } = v.parse(SetupStartResponse, await started.json());
  const { registrationRecord } = client.finishRegistration({
    keyStretching,
    password,
    clientRegistrationState,
    registrationResponse,
  });
  const finish: SetupFinishRequest = { flowId, registrationRecord, ...proof };
  await post(`${path}/finish`, finish);
}

/** Claims the server and signs in. */
export function createAccount(setupToken: string, username: string, typed: string): Promise<void> {
  const about: Omit<SetupStartRequest, 'registrationRequest'> = { setupToken, username };
  return register('/auth/setup', about, typed);
}

/** Replaces the person's password. */
export async function changePassword(proof: string, typed: string): Promise<void> {
  await register('/auth/password', {}, typed, { proof });
}

/** Uses a link from an admin, and signs in. */
export function join(secret: string, username: string, typed: string): Promise<void> {
  const about: Omit<JoinStartRequest, 'registrationRequest'> = { secret, username };
  return register('/auth/join', about, typed);
}

/** Shows the server that the person knows the password. Returns its last answer. */
async function prove(path: string, about: object, typed: string, wrong: Failure) {
  const password = normalised(typed);
  const client = await loadOpaque();
  const { startLoginRequest, clientLoginState } = client.startLogin({ password });
  const started = await post(`${path}/start`, { ...about, startLoginRequest });
  const { flowId, loginResponse } = v.parse(LoginStartResponse, await started.json());
  const finished = client.finishLogin({ keyStretching, password, clientLoginState, loginResponse });
  // The browser notices a wrong password first: there is nothing it could send then.
  if (!finished) throw wrong;
  const finish: LoginFinishRequest = { flowId, finishLoginRequest: finished.finishLoginRequest };
  return post(`${path}/finish`, finish);
}

export async function signIn(username: string, typed: string): Promise<void> {
  const about: Omit<LoginStartRequest, 'startLoginRequest'> = { username };
  const wrong = new Failure('login_failed', 'Username or password is wrong.');
  await prove('/auth/login', about, typed, wrong);
}

/** The password once more, for one step that nobody else should take. Returns what to send along with it. */
export async function confirm(typed: string): Promise<string> {
  const wrong = new Failure('password_wrong', 'This is not your password.');
  const answer = await prove('/auth/confirm', {}, typed, wrong);
  return v.parse(ConfirmResponse, await answer.json()).proof;
}
