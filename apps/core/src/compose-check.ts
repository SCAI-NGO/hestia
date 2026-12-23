// SPDX-License-Identifier: AGPL-3.0-only

// For tools/compose-check.sh only, which runs it inside the stack: a browser's side of Hestia, against the real server.
import { client, ready } from '@serenity-kit/opaque';
import { LoginStartResponse, SetupStartResponse } from 'hestia-protocol';
import * as v from 'valibot';

const [action, origin = '', setupToken = ''] = process.argv.slice(2);
const username = 'synthetic';
const password = 'synthetic correct horse battery staple';

function post(path: string, body: string, headers: Record<string, string> = {}) {
  return fetch(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
    body,
  });
}

async function send(path: string, body: unknown): Promise<unknown> {
  const response = await post(path, JSON.stringify(body));
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json().catch(() => undefined);
}

async function setUp() {
  const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
  const started = await send('/auth/setup/start', { setupToken, username, registrationRequest });
  const { flowId, registrationResponse } = v.parse(SetupStartResponse, started);
  const { registrationRecord } = client.finishRegistration({
    password,
    clientRegistrationState,
    registrationResponse,
  });
  await send('/auth/setup/finish', { flowId, registrationRecord });
}

async function signIn() {
  const { startLoginRequest, clientLoginState } = client.startLogin({ password });
  const started = await send('/auth/login/start', { username, startLoginRequest });
  const { flowId, loginResponse } = v.parse(LoginStartResponse, started);
  const finished = client.finishLogin({ clientLoginState, loginResponse, password });
  if (!finished) throw new Error('the server does not know the password any more');
  await send('/auth/login/finish', { flowId, finishLoginRequest: finished.finishLoginRequest });
}

/** Someone who invents an address for every attempt is still counted as one. */
async function forgeAddresses() {
  for (let attempt = 1; attempt <= 11; attempt++) {
    const { startLoginRequest } = client.startLogin({ password });
    const body = JSON.stringify({ username: `nobody-${attempt}`, startLoginRequest });
    const response = await post('/auth/login/start', body, {
      'X-Forwarded-For': `203.0.113.${attempt}`,
    });
    if (response.status === 429) return;
  }
  throw new Error('forged addresses lift the limit on attempts');
}

const actions: Record<string, () => Promise<void>> = { setUp, signIn, forgeAddresses };
const run = actions[action ?? ''];
if (!run) throw new Error('no such check');
await ready;
await run();
