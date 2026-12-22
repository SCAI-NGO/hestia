// SPDX-License-Identifier: Apache-2.0
// Local services with synthetic answers, which also record what they saw, so a test can ask.
import { createMcpHandler, McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { z } from 'zod';

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export function mock() {
  const seen: { path: string; aborted: boolean; sent: number; type: string | null; body: string }[] = [];
  const server = Bun.serve({
    port: 0,
    idleTimeout: 60,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/seen') return Response.json(seen);
      const note = { path: url.pathname, aborted: false, sent: 0, type: req.headers.get('content-type'), body: '' };
      seen.push(note);
      req.signal.addEventListener('abort', () => {
        note.aborted = true;
      });
      note.body = (await req.text()).slice(0, 2000);
      if (url.pathname === '/never') await sleep(20_000);
      if (url.pathname === '/redirect') return new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } });
      if (url.pathname === '/empty') return new Response(null, { status: 204 });
      if (url.pathname === '/v1/audio/transcriptions') return Response.json({ text: 'synthetic words' });
      if (url.pathname === '/big') {
        const chunk = new Uint8Array(65536).fill(7);
        const total = Number(url.searchParams.get('mb')) * 16;
        return new Response(
          new ReadableStream({
            pull(c) {
              if (note.sent++ >= total) return c.close();
              c.enqueue(chunk);
            },
          }),
        );
      }
      if (url.pathname === '/ticks' || url.pathname === '/v1/chat/completions') {
        const n = 200;
        return new Response(
          new ReadableStream({
            async pull(c) {
              await sleep(50);
              if (note.sent++ >= n) return c.close();
              c.enqueue(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: `${note.sent} ` } }] })}\n\n`);
            },
            cancel() {
              note.aborted = true;
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        );
      }
      return Response.json({ path: url.pathname });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, seen, stop: () => server.stop(true) };
}

function tools(log: string[]) {
  const server = new McpServer({ name: 'synthetic-home', version: '1.0.0' }, { capabilities: { logging: {} } });
  server.registerTool('lamp', { inputSchema: z.object({ on: z.boolean() }) }, async ({ on }) => ({
    content: [{ type: 'text', text: on ? 'lamp on' : 'lamp off' }],
  }));
  server.registerTool('slow', { inputSchema: z.object({ steps: z.number() }) }, async ({ steps }, ctx) => {
    const token = ctx.mcpReq._meta?.progressToken;
    for (let i = 1; i <= steps; i++) {
      if (ctx.mcpReq.signal.aborted) {
        log.push('slow cancelled');
        return { content: [] };
      }
      await sleep(50);
      if (token !== undefined)
        await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: i, total: steps } });
    }
    return { content: [{ type: 'text', text: 'done' }] };
  });
  return server;
}

/** Two MCP servers: /mcp keeps sessions (the 2025 protocol), /modern speaks the 2026-07-28 revision. */
export function mcp() {
  const log: string[] = [];
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const servers = new Map<string, McpServer>();
  const modern = createMcpHandler(() => tools(log));
  const server = Bun.serve({
    port: 0,
    idleTimeout: 60,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/log') return Response.json(log);
      if (url.pathname === '/modern') return modern.fetch(req);
      if (url.pathname === '/announce') {
        for (const s of servers.values()) s.sendToolListChanged();
        return new Response('ok');
      }
      const id = req.headers.get('mcp-session-id');
      log.push(`${req.method} ${id ? 'with session' : 'no session'}`);
      if (id) return sessions.get(id)?.handleRequest(req) ?? new Response('unknown', { status: 404 });
      const instance = tools(log);
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (sid) => {
          sessions.set(sid, transport);
          servers.set(sid, instance);
        },
        onsessionclosed: (sid) => {
          log.push('session closed');
          servers.delete(sid);
        },
      });
      await instance.connect(transport);
      return transport.handleRequest(req);
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, log, stop: () => server.stop(true) };
}
