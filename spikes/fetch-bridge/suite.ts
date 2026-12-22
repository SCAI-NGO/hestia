// SPDX-License-Identifier: Apache-2.0
// The same checks in Bun and in a browser. Everything goes through the bridge, the questions to the mocks too.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Client as ClientV1 } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as TransportV1 } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Ollama } from 'ollama/browser';
import OpenAI, { APIUserAbortError, NotFoundError, toFile } from 'openai';
import { connect } from './bridge.ts';

const MODEL = 'smollm2:135m';
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(what);
}
async function until(what: string, test: () => Promise<boolean>) {
  for (let i = 0; i < 40; i++) {
    if (await test()) return;
    await sleep(50);
  }
  throw new Error(`never happened: ${what}`);
}

export async function suite(link: string): Promise<{ name: string; ok: boolean; note: string }[]> {
  const bridge = await connect(link);
  const mockFetch = bridge.fetchFor('mock');
  const seen = async () => (await (await mockFetch('http://mock/seen')).json()) as { path: string; aborted: boolean; sent: number; type: string; body: string }[];
  const mcpLog = async () => (await (await bridge.fetchFor('mcp')('http://mcp/log')).json()) as string[];
  const openai = (service: string) => new OpenAI({ baseURL: 'http://service/v1', apiKey: 'none', fetch: bridge.fetchFor(service), dangerouslyAllowBrowser: true, maxRetries: 0 });
  const ollama = () => new Ollama({ host: 'http://service', fetch: bridge.fetchFor('ollama') });
  const say = [{ role: 'user' as const, content: 'Tell me a long story about a lighthouse keeper and the sea, with many details.' }];

  const checks: [string, () => Promise<string>][] = [
    ['openai: lists models', async () => {
      const models = (await openai('ollama').models.list()).data.map((m) => m.id);
      check(models.includes(MODEL), 'model missing');
      return models.join();
    }],
    ['openai: whole answer', async () => {
      const r = await openai('ollama').chat.completions.create({ model: MODEL, messages: say, max_tokens: 10 });
      check(r.choices[0]?.message.content, 'empty');
      return JSON.stringify(r.choices[0].message.content);
    }],
    ['openai: streams as it is made', async () => {
      const start = performance.now();
      const at: number[] = [];
      for await (const _ of await openai('ollama').chat.completions.create({ model: MODEL, messages: say, max_tokens: 60, stream: true })) at.push(performance.now() - start);
      check(at.length > 10, `only ${at.length} chunks`);
      check(at.at(-1)! - at[0]! > 100, 'all at once');
      return `${at.length} chunks, first ${at[0]!.toFixed()} ms, last ${at.at(-1)!.toFixed()} ms`;
    }],
    ['openai: leaving the loop stops the upstream', async () => {
      const before = (await seen()).length;
      for await (const _ of await openai('mock').chat.completions.create({ model: 'm', messages: say, stream: true })) break;
      await until('abort', async () => (await seen())[before]!.aborted);
      return `upstream stopped after ${(await seen())[before]!.sent} of 200 chunks`;
    }],
    ['openai: abort before the headers', async () => {
      const abort = new AbortController();
      const before = (await seen()).length;
      const call = new OpenAI({ baseURL: 'http://service', apiKey: 'none', fetch: bridge.fetchFor('mock'), dangerouslyAllowBrowser: true, maxRetries: 0 }).get('/never', { signal: abort.signal });
      const outcome = call.then(() => 'answered', (e) => e);
      await sleep(200);
      abort.abort();
      check((await outcome) instanceof APIUserAbortError, 'not APIUserAbortError');
      await until('abort', async () => (await seen())[before]!.aborted);
      return 'APIUserAbortError';
    }],
    ['openai: its own timeout works', async () => {
      const outcome = await new OpenAI({ baseURL: 'http://service', apiKey: 'none', fetch: bridge.fetchFor('mock'), dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 300 }).get('/never').then(() => 'answered', (e) => e.constructor.name);
      check(outcome === 'APIConnectionTimeoutError', String(outcome));
      return outcome;
    }],
    ['openai: errors keep their type', async () => {
      const e = await openai('ollama').chat.completions.create({ model: 'no-such-model', messages: say }).catch((e) => e);
      check(e instanceof NotFoundError, String(e));
      return e.message;
    }],
    ['openai: uploads a file as multipart', async () => {
      const before = (await seen()).length;
      const r = await openai('mock').audio.transcriptions.create({ model: 'm', file: await toFile(new Uint8Array(2000).fill(65), 'a.wav') });
      const note = (await seen())[before]!;
      check(r.text === 'synthetic words' && note.type.startsWith('multipart/form-data; boundary=') && note.body.includes('a.wav'), JSON.stringify(note).slice(0, 300));
      return note.type.slice(0, 40);
    }],
    ['ollama: lists and answers', async () => {
      const list = await ollama().list();
      check(list.models.length > 0, 'none');
      const r = await ollama().generate({ model: MODEL, prompt: 'Hi', options: { num_predict: 5 } });
      return JSON.stringify(r.response);
    }],
    ['ollama: streams', async () => {
      let n = 0;
      for await (const _ of await ollama().chat({ model: MODEL, messages: say, stream: true, options: { num_predict: 40 } })) n++;
      check(n > 10, `${n} parts`);
      return `${n} parts`;
    }],
    ['ollama: abort() stops it', async () => {
      const client = ollama();
      let n = 0;
      const name = await (async () => {
        for await (const _ of await client.chat({ model: MODEL, messages: say, stream: true, options: { num_predict: 4000 } })) if (++n === 5) client.abort();
        return 'ended';
      })().catch((e) => e.name);
      check(name === 'AbortError', name);
      check(n < 50, `${n} parts still came`);
      return `${name} after ${n} parts`;
    }],
    ...([['v2 client, sessions', 'mcp', undefined], ['v2 client, 2026-07-28', 'modern', { mode: 'auto' as const }]] as const).map(([label, path, versionNegotiation]): [string, () => Promise<string>] => [`mcp ${label}: tools, progress, cancel`, async () => {
      const client = new Client({ name: 'spike', version: '1' }, versionNegotiation ? { versionNegotiation } : {});
      const transport = new StreamableHTTPClientTransport(new URL(`http://mcp/${path}`), { fetch: bridge.fetchFor('mcp') });
      await client.connect(transport);
      check((await client.listTools()).tools.length === 2, 'tools');
      const lamp = await client.callTool({ name: 'lamp', arguments: { on: true } });
      check(JSON.stringify(lamp).includes('lamp on'), JSON.stringify(lamp));
      const at: number[] = [];
      await client.callTool({ name: 'slow', arguments: { steps: 6 } }, { onprogress: () => at.push(performance.now()) });
      check(at.length >= 5 && at.at(-1)! - at[0]! > 100, `progress ${at.length}`);
      const abort = new AbortController();
      const cancelled = (await mcpLog()).filter((l) => l === 'slow cancelled').length;
      const outcome = client.callTool({ name: 'slow', arguments: { steps: 60 } }, { signal: abort.signal }).then(() => 'answered', (e) => e.name);
      await sleep(200);
      abort.abort();
      check((await outcome) !== 'answered', 'not cancelled');
      await until('tool cancelled', async () => (await mcpLog()).filter((l) => l === 'slow cancelled').length > cancelled);
      const session = transport.sessionId;
      if (path === 'mcp') {
        check(session, 'no session id');
        await transport.terminateSession();
        check((await mcpLog()).includes('session closed'), 'session not closed');
      }
      const version = client.getNegotiatedProtocolVersion();
      await client.close();
      return `protocol ${version}, ${at.length} progress notes, ${session ? 'session id kept' : 'no session'}`;
    }]),
    ['mcp v1 client: session and a message from the server', async () => {
      const client = new ClientV1({ name: 'spike', version: '1' });
      let changed = 0;
      client.fallbackNotificationHandler = async (n) => {
        if (n.method === 'notifications/tools/list_changed') changed++;
      };
      const transport = new TransportV1(new URL('http://mcp/mcp'), { fetch: bridge.fetchFor('mcp') });
      await client.connect(transport as never);
      await client.listTools();
      await sleep(200); // the client opens its listening stream after the handshake
      await bridge.fetchFor('mcp')('http://mcp/announce');
      await until('notification', async () => changed > 0);
      await client.close();
      return 'tools/list_changed arrived on the open GET stream';
    }],
    ['bridge: a slow call does not block 30 others', async () => {
      const slow = mockFetch('http://mock/ticks').then((r) => r.body!.getReader());
      const start = performance.now();
      await Promise.all(Array.from({ length: 30 }, (_, i) => mockFetch(`http://mock/n${i}`).then((r) => r.json())));
      const ms = performance.now() - start;
      await (await slow).cancel();
      check(ms < 2000, `${ms} ms`);
      return `${ms.toFixed()} ms for 30`;
    }],
    ['bridge: 100 MB, whole', async () => {
      const start = performance.now();
      const r = await mockFetch('http://mock/big?mb=100');
      let n = 0;
      for (const reader = r.body!.getReader(); ; ) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
      }
      check(n === 100 * 1048576, `${n}`);
      return `${((n / 1048576 / (performance.now() - start)) * 1000).toFixed()} MB/s, not encrypted`;
    }],
    ['bridge: a reader that stops holds the upstream back', async () => {
      const before = (await seen()).length;
      const reader = (await mockFetch('http://mock/big?mb=100')).body!.getReader();
      await reader.read();
      await sleep(500);
      const sent = (await seen())[before]!.sent;
      await reader.cancel();
      check(sent < 400, `${sent} of 1600 chunks sent`);
      return `${sent} of 1600 chunks left the upstream`;
    }],
    ['bridge: redirects come back, 204 works, unknown services fail', async () => {
      const r = await mockFetch('http://mock/redirect', { redirect: 'manual' });
      check(r.status === 302 && r.headers.get('location') === 'http://10.0.0.1/', `${r.status}`);
      check((await mockFetch('http://mock/empty')).status === 204, '204');
      const e = await bridge.fetchFor('nope')('http://x/').catch((e) => e);
      check(e instanceof TypeError, String(e));
      return e.message;
    }],
    ['bridge: nothing left over', async () => {
      check(bridge.open() === 0, `${bridge.open()} open`);
      return 'no open streams';
    }],
  ];

  const results = [];
  for (const [name, run] of checks) {
    const limit = sleep(20_000).then(() => Promise.reject(new Error('took over 20 s')));
    limit.catch(() => {});
    results.push(await Promise.race([run(), limit]).then((note) => ({ name, ok: true, note }), (e) => ({ name, ok: false, note: `${e?.name}: ${e?.message}` })));
  }
  bridge.close();
  return results;
}
