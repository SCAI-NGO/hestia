// SPDX-License-Identifier: AGPL-3.0-only
import {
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

/** Claims the server and signs in. */
export async function createAccount(
  setupToken: string,
  username: string,
  typed: string,
): Promise<void> {
  const password = normalised(typed);
  const client = await loadOpaque();
  const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
  const start: SetupStartRequest = { setupToken, username, registrationRequest };
  const started = await post('/auth/setup/start', start);
  const { flowId, registrationResponse } = v.parse(SetupStartResponse, await started.json());
  const { registrationRecord } = client.finishRegistration({
    keyStretching,
    password,
    clientRegistrationState,
    registrationResponse,
  });
  const finish: SetupFinishRequest = { flowId, registrationRecord };
  await post('/auth/setup/finish', finish);
}

export async function signIn(username: string, typed: string): Promise<void> {
  const password = normalised(typed);
  const client = await loadOpaque();
  const { startLoginRequest, clientLoginState } = client.startLogin({ password });
  const start: LoginStartRequest = { username, startLoginRequest };
  const started = await post('/auth/login/start', start);
  const { flowId, loginResponse } = v.parse(LoginStartResponse, await started.json());
  const finished = client.finishLogin({ keyStretching, password, clientLoginState, loginResponse });
  // The browser notices a wrong password first: there is nothing it could send then.
  if (!finished) throw new Failure('login_failed', 'Username or password is wrong.');
  const finish: LoginFinishRequest = { flowId, finishLoginRequest: finished.finishLoginRequest };
  await post('/auth/login/finish', finish);
}
