// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, test } from 'bun:test';
import { probe } from './probe.ts';

let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));

const at = (answer: (request: Request) => Response | Promise<Response>, path = '') => {
  server = Bun.serve({ port: 0, fetch: answer });
  return `http://127.0.0.1:${server.port}${path}`;
};
const entry = (address: string, ...classes: string[]) => ({ id: 's', name: 'S', address, classes });
const outside = { inContainer: false };
const only = (path: string, answer: unknown) => (request: Request) =>
  new URL(request.url).pathname === path
    ? Response.json(answer)
    : new Response('', { status: 404 });

test('an Ollama', async () => {
  const address = at(only('/api/version', { version: '0.12.0' }));
  expect(await probe(entry(address, 'llm::ollama'), outside)).toEqual({
    works: true,
    findings: [{ found: 'ollama', version: '0.12.0' }],
  });
  expect((await probe(entry(address, 'llm::openai'), outside)).works).toBe(false);
});

test.each(['/v1/models', '/models'])('an OpenAI-compatible service at %s', async (path) => {
  const address = at(only(path, { object: 'list', data: [{ id: 'a' }, { id: 'b' }] }));
  const { works, findings } = await probe(entry(address, 'llm::openai'), outside);
  expect(works).toBe(true);
  expect(findings).toEqual([{ found: 'openai', count: 2 }]);
});

test('an MCP server, answering as an event stream', async () => {
  const address = at(async (request) => {
    const { method, id } = (await request.json()) as { method: string; id: number };
    if (method !== 'initialize' || new URL(request.url).pathname !== '/mcp') {
      return new Response('', { status: 400 });
    }
    const result = { protocolVersion: '2025-06-18', serverInfo: { name: 'Synthetic' } };
    // It stays open, as servers may.
    return new Response(
      new ReadableStream({
        start: (controller) =>
          controller.enqueue(
            new TextEncoder().encode(
              `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`,
            ),
          ),
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  }, '/mcp');
  const { works, findings } = await probe(entry(address, 'mcp::http'), outside);
  expect(findings).toEqual([{ found: 'mcp', name: 'Synthetic' }]);
  expect(works).toBe(true);
});

test('something else, of which only the answer can be checked', async () => {
  const address = at(() => new Response('', { status: 404 }));
  const { works, findings } = await probe(entry(address, 'x::own'), outside);
  expect(works).toBe(true);
  expect(findings).toEqual([{ found: 'answers' }]);
});

test('says that the key is refused, and sends the one that is kept', async () => {
  const address = at((request) =>
    request.headers.get('X-Key') === 'synthetic'
      ? Response.json({ data: [] })
      : new Response('', { status: 401 }),
  );
  const service = entry(address, 'llm::openai');
  expect((await probe(service, outside)).findings).toEqual([{ found: 'key_missing' }]);
  const header = { name: 'X-Key', value: 'synthetic' };
  expect((await probe({ ...service, header }, outside)).works).toBe(true);
  const wrong = { ...header, value: 'other' };
  expect((await probe({ ...service, header: wrong }, outside)).findings).toEqual([
    { found: 'key_refused' },
  ]);
});

test('names the place it is sent to, and does not go there', async () => {
  let asked = 0;
  const address = at(() => {
    asked++;
    return new Response(null, { status: 307, headers: { Location: '/mcp/' } });
  }, '/mcp');
  const { works, findings } = await probe(entry(address, 'mcp::http'), outside);
  expect(works).toBe(false);
  expect(findings).toEqual([{ found: 'elsewhere', address: `${address}/` }]);
  expect(asked).toBe(1);
});

test('nothing there: in a container with the reason why', async () => {
  const address = at(() => new Response(''));
  await server?.stop(true);
  const { host } = new URL(address);
  expect(await probe(entry(address, 'llm::ollama'), outside)).toEqual({
    works: false,
    findings: [{ found: 'nothing', host }],
  });
  expect((await probe(entry(address), { inContainer: true })).findings).toEqual([
    { found: 'nothing_container', host },
  ]);
});

test('does not wait for ever', async () => {
  const address = at(async () => {
    await Bun.sleep(5000);
    return new Response('');
  });
  expect(await probe(entry(address), { ...outside, patience: 50 })).toEqual({
    works: false,
    findings: [{ found: 'no_answer' }],
  });
});
