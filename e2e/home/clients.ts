// SPDX-License-Identifier: AGPL-3.0-only

// The official libraries, given nothing but `url` and `fetch` of a service at home. They run in the browser, so what
// fails throws, and the test shows it.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Client as FirstClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as FirstTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Service } from 'hestia-client';
import { Ollama } from 'ollama/browser';
import OpenAI, {
  APIConnectionTimeoutError,
  APIUserAbortError,
  NotFoundError,
  toFile,
} from 'openai';

const model = 'synthetic:1b';
const messages = [{ role: 'user' as const, content: 'A synthetic question' }];
const long = 10_000;

interface Seen {
  path: string;
  type: string | null;
  body: string;
  sent: number;
  ended: boolean;
}

function assert(holds: unknown, what: string): asserts holds {
  if (!holds) throw new Error(what);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what: string, holds: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await holds()) return;
    await wait(50);
  }
  throw new Error(`This never happened: ${what}`);
}

const seenBy = async <T>(service: Service): Promise<T[]> =>
  (await service.fetch(`${service.url}/seen`)).json();

/** That the service was told to stop, long before its end. */
async function expectEnded(service: Service, path: string): Promise<void> {
  const last = async () => (await seenBy<Seen>(service)).findLast((note) => note.path === path);
  await until(`${path} ends`, async () => (await last())?.ended === true);
  const sent = (await last())?.sent ?? 0;
  assert(sent < 1000, `${sent} pieces were sent all the same`);
}

/** That pieces came one by one, and not all at the end. */
function expectSpread(at: readonly number[], pieces: number): void {
  assert(at.length === pieces, `${at.length} pieces instead of ${pieces}`);
  const took = (at.at(-1) ?? 0) - (at[0] ?? 0);
  // Each comes 30 ms after the one before; a busy browser may take several at once.
  assert(took > pieces * 15, `all ${pieces} pieces within ${took} ms`);
}

async function openai(service: Service): Promise<void> {
  const { url, fetch } = service;
  const options = { apiKey: 'none', fetch, dangerouslyAllowBrowser: true, maxRetries: 0 };
  const client = new OpenAI({ ...options, baseURL: `${url}/v1` });
  const root = new OpenAI({ ...options, baseURL: url });

  const { data } = await client.models.list();
  assert(data[0]?.id === model, 'models');
  const whole = await client.chat.completions.create({ model, messages });
  assert(whole.choices[0]?.message.content === 'synthetic words', 'whole answer');

  const at: number[] = [];
  const stream = { model, messages, stream: true } as const;
  for await (const _ of await client.chat.completions.create({ ...stream, max_tokens: 20 })) {
    at.push(performance.now());
  }
  expectSpread(at, 20);

  for await (const _ of await client.chat.completions.create({ ...stream, max_tokens: long }))
    break;
  await expectEnded(service, '/v1/chat/completions');

  const abort = new AbortController();
  const given = root.get('/never', { signal: abort.signal }).then(
    () => 'answered',
    (error) => error,
  );
  await until('/never is asked', async () =>
    (await seenBy<Seen>(service)).some(({ path }) => path === '/never'),
  );
  abort.abort();
  assert((await given) instanceof APIUserAbortError, 'giving up before the answer');
  await expectEnded(service, '/never');

  const late = await root.get('/never', { timeout: 300 }).catch((error) => error);
  assert(late instanceof APIConnectionTimeoutError, `timeout: ${late}`);
  const unknown = await client.chat.completions
    .create({ model: 'no-such-model', messages })
    .catch((error) => error);
  assert(unknown instanceof NotFoundError, `unknown model: ${unknown}`);

  const file = await toFile(new Uint8Array(2000).fill(65), 'words.wav');
  const heard = await client.audio.transcriptions.create({ model, file });
  assert(heard.text === 'synthetic words', 'upload');
  const upload = (await seenBy<Seen>(service)).findLast(({ path }) => path.endsWith('scriptions'));
  assert(upload?.type?.startsWith('multipart/form-data; boundary='), `sent as ${upload?.type}`);
  assert(upload?.body.includes('words.wav'), 'the name of the file');
}

async function ollama(service: Service): Promise<void> {
  const { url, fetch } = service;
  const client = new Ollama({ host: url, fetch });
  assert((await client.list()).models[0]?.name === model, 'models');
  const said = await client.generate({ model, prompt: 'Grüße 🏠' });
  assert(said.response === 'You said: Grüße 🏠', `answered ${said.response}`);

  const at: number[] = [];
  const stream = { model, messages, stream: true } as const;
  for await (const _ of await client.chat({ ...stream, options: { num_predict: 20 } })) {
    at.push(performance.now());
  }
  expectSpread(at, 20);

  let pieces = 0;
  const given = await (async () => {
    for await (const _ of await client.chat({ ...stream, options: { num_predict: long } })) {
      if (++pieces === 3) client.abort();
    }
  })().catch((error) => error);
  assert(given?.name === 'AbortError', `giving up: ${given}`);
  await expectEnded(service, '/api/chat');
}

/** With sessions, or `modern`: the revision 2026-07-28, which has none. */
async function mcp({ url, fetch }: Service, modern: boolean): Promise<void> {
  const client = new Client(
    { name: 'synthetic', version: '1' },
    modern ? { versionNegotiation: { mode: 'auto' } } : {},
  );
  const transport = new StreamableHTTPClientTransport(new URL(url), { fetch });
  await client.connect(transport);
  assert((await client.listTools()).tools.length === 2, 'tools');
  const lamp = await client.callTool({ name: 'lamp', arguments: { on: true } });
  assert(JSON.stringify(lamp).includes('lamp on'), JSON.stringify(lamp));

  const at: number[] = [];
  await client.callTool(
    { name: 'slow', arguments: { steps: 10 } },
    { onprogress: () => at.push(performance.now()) },
  );
  assert(at.length >= 9, `${at.length} notes of progress`);
  assert((at.at(-1) ?? 0) - (at[0] ?? 0) > 100, 'all notes of progress at once');

  const abort = new AbortController();
  const given = client
    .callTool({ name: 'slow', arguments: { steps: 1000 } }, { signal: abort.signal })
    .then(
      () => 'answered',
      () => 'given up',
    );
  await wait(200);
  abort.abort();
  assert((await given) === 'given up', 'giving up');
  if (!modern) {
    assert(transport.sessionId, 'no session');
    await transport.terminateSession();
  }
  await client.close();
}

/** The library's first generation, and a message that the server begins. */
async function mcpFirst({ url, fetch }: Service): Promise<void> {
  const client = new FirstClient({ name: 'synthetic', version: '1' });
  let changes = 0;
  client.fallbackNotificationHandler = async ({ method }) => {
    if (method === 'notifications/tools/list_changed') changes++;
  };
  await client.connect(new FirstTransport(new URL(url), { fetch }) as never);
  assert((await client.listTools()).tools.length === 2, 'tools');
  await until('a message from the server', () => changes > 0);
  await client.close();
}

/** What no library does, but an app may. */
async function plain({ url, fetch, WebSocket }: Service): Promise<void> {
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    const answer = await fetch(`${url}/any?a=ä`, {
      method,
      ...(method !== 'GET' && { body: 'body' }),
    });
    const said = await answer.json();
    assert(said.method === method && said.path === '/any', JSON.stringify(said));
    assert(said.length === (method === 'GET' ? 0 : 4), `${method} with ${said.length} bytes`);
  }
  const big = await (await fetch(`${url}/big?mib=20`)).arrayBuffer();
  assert(big.byteLength === 20 * 1024 * 1024, `${big.byteLength} bytes`);
  const sent = await fetch(`${url}/any`, {
    method: 'POST',
    body: new Uint8Array(20 * 1024 * 1024),
  });
  assert((await sent.json()).length === 20 * 1024 * 1024, 'a large request');
  assert((await fetch(`${url}/empty`)).status === 204, 'no content');
  const moved = await fetch(`${url}/moved`, { redirect: 'manual' });
  assert(moved.headers.get('Location') === 'http://10.0.0.1/', 'a redirect to elsewhere');

  const socket = new WebSocket(`${url}/socket`);
  socket.binaryType = 'arraybuffer';
  const got: unknown[] = [];
  const closed = new Promise<CloseEvent>((resolve) => {
    socket.onclose = resolve;
  });
  socket.onmessage = ({ data }) => got.push(data);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  socket.send('Grüße');
  socket.send(new Uint8Array(200_000).fill(7));
  await until('both messages come back', () => got.length === 2);
  assert(got[0] === 'Grüße', 'text');
  assert((got[1] as ArrayBuffer).byteLength === 200_000, 'bytes');
  socket.send('close');
  const { code, reason } = await closed;
  assert(code === 4001 && reason === 'as you like', `closed with ${code} ${reason}`);
}

export const checks = { openai, ollama, mcp, mcpFirst, plain };
