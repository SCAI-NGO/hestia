// SPDX-License-Identifier: AGPL-3.0-only

// For tools/compose-check.sh only, which runs it inside the stack: a browser's side of Hestia, against the real server.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { client, ready } from '@serenity-kit/opaque';
import {
  ApproveResponse,
  blobPartBytes,
  EnrolResponse,
  ErrorBody,
  keyStretching,
  LoginStartResponse,
  NewHomeResponse,
  packRelay,
  proxyHeaders,
  RegistrationResponse,
  Relay,
  readEnrolmentCode,
  relayHeaderBytes,
  relayReady,
  requestBytes,
  SetupStartResponse,
  Targets,
  TokenResponse,
} from 'hestia-protocol';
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
    keyStretching,
    password,
    clientRegistrationState,
    registrationResponse,
  });
  await send('/auth/setup/finish', { flowId, registrationRecord });
}

/** Returns the cookie. */
async function signIn(): Promise<string> {
  const { startLoginRequest, clientLoginState } = client.startLogin({ password });
  const started = await send('/auth/login/start', { username, startLoginRequest });
  const { flowId, loginResponse } = v.parse(LoginStartResponse, started);
  const finished = client.finishLogin({ keyStretching, clientLoginState, loginResponse, password });
  if (!finished) throw new Error('the server does not know the password any more');
  const { finishLoginRequest } = finished;
  const answer = await post('/auth/login/finish', JSON.stringify({ flowId, finishLoginRequest }));
  if (!answer.ok) throw new Error(`signing in answered ${answer.status}`);
  return answer.headers.get('Set-Cookie')?.split(';', 1)[0] ?? '';
}

const appOrigin = 'http://localhost:5173';

/** Lets an app in, as its SDK and the person do it together. Returns its access token. */
async function connectApp(scope = 'records'): Promise<string> {
  const Cookie = await signIn();
  const redirect_uri = `${appOrigin}/`;
  const registration = {
    client_name: 'Synthetic',
    app_domain: 'example.synthetic',
    redirect_uris: [redirect_uri],
    token_endpoint_auth_method: 'none',
    scope,
  };
  const registered = await post('/oauth/register', JSON.stringify(registration), {
    Origin: appOrigin,
  });
  const { client_id } = v.parse(RegistrationResponse, await registered.json());
  const code_verifier = randomBytes(32).toString('base64url');
  const decision = {
    response_type: 'code',
    client_id,
    redirect_uri,
    scope,
    state: 'synthetic',
    code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
    code_challenge_method: 'S256',
    approve: true,
    otherOrigins: [],
  };
  const approved = await post('/oauth/approve', JSON.stringify(decision), { Cookie });
  const { redirect } = v.parse(ApproveResponse, await approved.json());
  const code = new URL(redirect).searchParams.get('code') ?? '';
  const grant = { grant_type: 'authorization_code', client_id, code, redirect_uri, code_verifier };
  const answer = await post('/oauth/token', new URLSearchParams(grant).toString(), {
    'Content-Type': 'application/x-www-form-urlencoded',
    Origin: appOrigin,
  });
  return v.parse(TokenResponse, await answer.json()).access_token;
}

/** What an app sends to the records, with a pause of `pauseMs` in its middle. Fails if a browser would hide the answer. */
function upload(token: string, body: Buffer, pauseMs = 0) {
  return new Promise<{ status: number | undefined; text: string }>((resolve, reject) => {
    const { request } = origin.startsWith('https:') ? https : http;
    const sending = request(`${origin}/api/v1/records/get`, {
      method: 'POST',
      headers: {
        Origin: appOrigin,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': body.length,
      },
    });
    sending.on('error', reject);
    sending.on('response', async (answer) => {
      const { statusCode: status, headers } = answer;
      if (headers['access-control-allow-origin'] !== appOrigin) {
        reject(new Error(`a browser would hide this answer: ${status}`));
      }
      let text = '';
      for await (const chunk of answer) text += chunk;
      resolve({ status, text });
    });
    const middle = Math.floor(body.length / 2);
    sending.write(body.subarray(0, middle));
    setTimeout(() => sending.end(body.subarray(middle)), pauseMs);
  });
}

/** An app is told that it sent too much, and by whom does not matter to it. */
async function sendTooMuch() {
  const token = await connectApp();
  // More than once: core answers while Caddy is still sending, so the order can differ.
  for (const size of [requestBytes + 1, requestBytes + 1024 * 1024, 8 * 1024 * 1024]) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const { status, text } = await upload(token, Buffer.alloc(size, ' '));
      if (status !== 413 || !text.includes('"too_large"')) {
        throw new Error(`${size} bytes: ${status} ${text}`);
      }
    }
  }
}

/** The largest piece of a file that an app sends in one request. */
async function sendPart() {
  const Authorization = `Bearer ${await connectApp('records blobs')}`;
  const headers = { Authorization, Origin: appOrigin };
  const blob = { id: randomBytes(16).toString('base64url'), size: blobPartBytes };
  const begun = await post('/api/v1/blobs', JSON.stringify(blob), headers);
  if (!begun.ok) throw new Error(`beginning a file answered ${begun.status}`);
  const sent = await fetch(`${origin}/api/v1/blobs/${blob.id}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Upload-Offset': '0' },
    body: randomBytes(blobPartBytes),
  });
  if (!sent.ok) throw new Error(`a part of ${blobPartBytes} bytes: ${sent.status}`);
}

/** Longer than the ten seconds after which Bun ends a silent connection unless told otherwise (main.ts). */
async function pauseWhileSending() {
  const id = Buffer.alloc(16).toString('base64url');
  const body = Buffer.from(JSON.stringify({ records: [{ collection: id, id }] }));
  const { status, text } = await upload(await connectApp(), body, 14_000);
  if (status !== 200) throw new Error(`${status} ${text}`);
}

/** Whatever stands before core must pass each event on at once, compressing or not. */
async function hearOfChange() {
  const Authorization = `Bearer ${await connectApp()}`;
  const headers = { Authorization, Origin: appOrigin, 'Accept-Encoding': 'zstd, gzip' };
  const line = await fetch(`${origin}/api/v1/events`, { headers });
  const reader = line.body?.pipeThrough(new TextDecoderStream()).getReader();
  const next = async () => {
    const late = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('the live signal did not come within 2 seconds')), 2000),
    );
    return String((await Promise.race([reader?.read(), late]))?.value);
  };
  if (!(await next()).startsWith('data:')) throw new Error('the live signal does not begin');
  const id = randomBytes(16).toString('base64url');
  const record = { collection: id, id, base: 0, rev: 1, deleted: false, envelope: 1, body: 'AAAA' };
  const body = JSON.stringify({ items: [record] });
  const written = await post('/api/v1/records/batch', body, { Authorization, Origin: appOrigin });
  if (!written.ok) throw new Error(`writing answered ${written.status}`);
  if (!(await next()).startsWith('data:')) throw new Error('the live signal says something else');
  process.exit(0); // The line would stay open.
}

/** Both lines of the home link pass through Caddy, and stay open beyond the time a silent connection is given. */
async function reachHome() {
  const added = await post('/auth/homes', JSON.stringify({ name: 'synthetic' }), {
    Cookie: await signIn(),
  });
  const { id, code } = v.parse(NewHomeResponse, await added.json());
  const secret = readEnrolmentCode(code)?.secret;
  const { credential } = v.parse(EnrolResponse, await send('/link/enrol', { secret }));

  const open = async (path: string, hello: unknown) => {
    const socket = new WebSocket(origin.replace('http', 'ws') + path, {
      headers: { Origin: appOrigin },
    });
    socket.binaryType = 'arraybuffer';
    const heard: Uint8Array[] = [];
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => socket.send(JSON.stringify(hello));
      socket.onclose = ({ code }) => reject(new Error(`${path} was closed with ${code}`));
      socket.onmessage = ({ data }) => {
        if (data === relayReady) resolve();
        else if (typeof data !== 'string') heard.push(new Uint8Array(data));
      };
    });
    return { socket, heard };
  };
  const home = await open('/link/connect', { credential });
  const app = await open('/api/v1/link/connect', { token: await connectApp('link'), home: id });
  // Longer than the pause between two signs of life, so that one has passed.
  await Bun.sleep(27_000);

  const said = new Uint8Array(randomBytes(65_000));
  app.socket.send(said);
  while (home.heard.length < 2) await Bun.sleep(20);
  const arrived = home.heard[1] ?? new Uint8Array();
  if (!Buffer.from(arrived.subarray(relayHeaderBytes)).equals(said)) throw new Error('changed');
  home.socket.send(new Uint8Array(packRelay(Relay.DATA, 1, said)));
  while (app.heard.length < 1) await Bun.sleep(20);
  if (!Buffer.from(app.heard[0] ?? []).equals(said)) throw new Error('changed on the way back');
  process.exit(0); // The lines would stay open.
}

/** Through everything in front, but never to a stranger: this check must not depend on the internet. */
async function callThroughProxy() {
  const token = await connectApp('proxy');
  const target = 'https://core.internal.example';
  const call = (to: string, body?: Uint8Array<ArrayBuffer>) =>
    fetch(`${origin}/api/v1/proxy`, {
      method: 'POST',
      headers: {
        Origin: appOrigin,
        [proxyHeaders.authorization]: `Bearer ${token}`,
        [proxyHeaders.target]: to,
      },
      ...(body && { body }),
    });
  const expectCode = async (response: Response, expected: string) => {
    const { code } = v.parse(ErrorBody, await response.json()).error;
    if (code !== expected) throw new Error(`${expected} expected, got ${code}`);
    // Or an app could not read it.
    const allowed = response.headers.get('Access-Control-Allow-Origin');
    if (allowed !== appOrigin) throw new Error(`open to ${allowed}`);
  };
  await expectCode(await call(target), 'target_not_approved');

  const headers = { Authorization: `Bearer ${token}`, Origin: appOrigin };
  const Cookie = await signIn();
  for (const to of [target, 'https://core']) {
    await post('/api/v1/proxy/targets', JSON.stringify({ origin: to }), headers);
    const { apps } = v.parse(
      Targets,
      await (await fetch(`${origin}/auth/targets`, { headers: { Cookie } })).json(),
    );
    const domain = apps.find(({ targets }) => targets.some((known) => known.origin === to))?.domain;
    await post('/auth/targets/approve', JSON.stringify({ domain, origin: to }), { Cookie });
  }
  // Nobody has this name.
  await expectCode(await call(target), 'target_unreachable');
  // More than anything else may take. It is Hestia's neighbour, in the network of the containers.
  await expectCode(await call('https://core', new Uint8Array(20 * 1024 * 1024)), 'target_blocked');
}

/** For sidecar-check.sh: a code for the program at home. */
async function addHome() {
  const added = await post('/auth/homes', JSON.stringify({ name: 'synthetic' }), {
    Cookie: await signIn(),
  });
  console.log(v.parse(NewHomeResponse, await added.json()).code);
}
/** The same, for the app. */
const appToken = async () => console.log(await connectApp('records link'));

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

const actions: Record<string, () => Promise<unknown>> = {
  setUp,
  signIn,
  sendTooMuch,
  sendPart,
  pauseWhileSending,
  hearOfChange,
  reachHome,
  callThroughProxy,
  addHome,
  appToken,
  forgeAddresses,
};
const run = actions[action ?? ''];
if (!run) throw new Error('no such check');
await ready;
await run();
