// SPDX-License-Identifier: AGPL-3.0-only

// What runs at the person's home, with made-up answers: something that speaks as Ollama does, in both of its languages,
// and an MCP server. They write down what they saw, so that a test can ask.
import {
  createMcpHandler,
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import { z } from 'zod';

const model = 'synthetic:1b';
/** Between two pieces of an answer. */
const beat = 30;
const json = (value: unknown) => `${JSON.stringify(value)}\n`;
const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;

interface Seen {
  path: string;
  type: string | null;
  body: string;
  sent: number;
  ended: boolean;
}

function models() {
  const seen: Seen[] = [];
  /** `pieces` one after the other, until the other side has had enough. */
  const stream = (note: Seen, type: string, pieces: number, piece: (n: number) => string) =>
    new Response(
      new ReadableStream({
        async pull(controller) {
          await Bun.sleep(beat);
          if (note.sent >= pieces) return controller.close();
          note.sent++;
          controller.enqueue(new TextEncoder().encode(piece(note.sent)));
        },
        cancel() {
          note.ended = true;
        },
      }),
      { headers: { 'Content-Type': type } },
    );
  return Bun.serve<undefined>({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    maxRequestBodySize: 100 * 1024 * 1024,
    async fetch(request, server) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === '/seen') return Response.json(seen);
      if (pathname === '/socket') {
        if (server.upgrade(request, { data: undefined })) return undefined;
        return new Response(null, { status: 400 });
      }
      const note: Seen = {
        path: pathname,
        type: request.headers.get('Content-Type'),
        body: '',
        sent: 0,
        ended: false,
      };
      seen.push(note);
      request.signal.addEventListener('abort', () => {
        note.ended = true;
      });
      const sent = await request.text();
      note.body = sent.slice(0, 2000);
      const asked = note.type === 'application/json' && sent ? JSON.parse(sent) : {};
      if (asked.model && asked.model !== model) {
        const message = `model "${asked.model}" not found`;
        const error = pathname.startsWith('/v1') ? { message, type: 'not_found_error' } : message;
        return Response.json({ error }, { status: 404 });
      }
      const pieces = asked.options?.num_predict ?? asked.max_tokens ?? 20;
      switch (pathname) {
        case '/api/version':
          return Response.json({ version: '0.0.0-synthetic' });
        case '/api/tags':
          return Response.json({ models: [{ name: model, model }] });
        case '/api/generate':
          return Response.json({ model, response: `You said: ${asked.prompt}`, done: true });
        case '/api/chat':
          return stream(note, 'application/x-ndjson', pieces, (n) =>
            json({ model, message: { role: 'assistant', content: `${n} ` }, done: n === pieces }),
          );
        case '/v1/models':
          return Response.json({ object: 'list', data: [{ id: model, object: 'model' }] });
        case '/v1/chat/completions': {
          const said = { id: 'x', created: 1, model };
          if (asked.stream) {
            return stream(note, 'text/event-stream', pieces, (n) =>
              event({
                ...said,
                object: 'chat.completion.chunk',
                choices: [{ index: 0, delta: { content: `${n} ` } }],
              }),
            );
          }
          const message = { role: 'assistant', content: 'synthetic words' };
          return Response.json({
            ...said,
            object: 'chat.completion',
            choices: [{ index: 0, message }],
          });
        }
        case '/v1/audio/transcriptions':
          return Response.json({ text: 'synthetic words' });
        case '/never':
          await Bun.sleep(30_000);
          return new Response();
        case '/big':
          return new Response(new Uint8Array(Number(searchParams.get('mib')) * 1024 * 1024));
        case '/moved':
          return new Response(null, { status: 302, headers: { Location: 'http://10.0.0.1/' } });
        case '/empty':
          return new Response(null, { status: 204 });
      }
      return Response.json({ path: pathname, method: request.method, length: sent.length });
    },
    websocket: {
      message(socket, message) {
        if (message === 'close') socket.close(4001, 'as you like');
        else socket.send(message);
      },
    },
  });
}

/** `/mcp` keeps sessions, as the 2025 protocol has them; `/modern` speaks the revision 2026-07-28. */
function tools() {
  const seen: string[] = [];
  const sessions = new Map<
    string,
    { server: McpServer; transport: WebStandardStreamableHTTPServerTransport }
  >();
  const make = () => {
    const server = new McpServer({ name: 'synthetic-home', version: '1.0.0' });
    server.registerTool('lamp', { inputSchema: z.object({ on: z.boolean() }) }, ({ on }) => ({
      content: [{ type: 'text', text: on ? 'lamp on' : 'lamp off' }],
    }));
    server.registerTool(
      'slow',
      { inputSchema: z.object({ steps: z.number() }) },
      async ({ steps }, context) => {
        const progressToken = context.mcpReq._meta?.progressToken;
        for (let progress = 1; progress <= steps; progress++) {
          if (context.mcpReq.signal.aborted) {
            seen.push('slow cancelled');
            return { content: [] };
          }
          await Bun.sleep(beat);
          if (progressToken !== undefined) {
            await context.mcpReq.notify({
              method: 'notifications/progress',
              params: { progressToken, progress, total: steps },
            });
          }
        }
        return { content: [{ type: 'text', text: 'done' }] };
      },
    );
    return server;
  };
  const modern = createMcpHandler(make);
  return Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === '/seen') return Response.json(seen);
      if (pathname === '/announce') {
        for (const { server } of sessions.values()) server.sendToolListChanged();
        return new Response(null, { status: 204 });
      }
      if (pathname === '/modern') return modern.fetch(request);
      const id = request.headers.get('Mcp-Session-Id');
      if (id) {
        const session = sessions.get(id);
        return session?.transport.handleRequest(request) ?? new Response(null, { status: 404 });
      }
      const server = make();
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, { server, transport });
        },
        onsessionclosed: (id) => {
          seen.push('session closed');
          sessions.delete(id);
        },
      });
      await server.connect(transport);
      return transport.handleRequest(request);
    },
  });
}

console.log(`Services on ${models().port} and ${tools().port}`);
