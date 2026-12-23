// SPDX-License-Identifier: AGPL-3.0-only

// For tests only: a service at home, and an app that knows no more than the protocol.
import { loadNoise } from 'hestia-noise';
import {
  Frame,
  type FrameType,
  fromBase64Url,
  linkPrologue,
  Mux,
  type Open,
  SocketFlag,
  writeJson,
} from 'hestia-protocol';
import type { LinkEntry } from './store.ts';

export const noise = await loadNoise();
const text = new TextDecoder();
export const bytesOf = (id: string) => fromBase64Url(id) ?? new Uint8Array();

export interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
  sent: number;
  ended: boolean;
}

/** Answers by path, and remembers what it was asked. */
export function service() {
  const seen: Seen[] = [];
  const sockets: string[] = [];
  const server = Bun.serve<{ note: Seen }, never>({
    port: 0,
    idleTimeout: 60,
    maxRequestBodySize: 2 ** 30,
    async fetch(request, server) {
      const { pathname, search } = new URL(request.url);
      const headers = Object.fromEntries(request.headers);
      const note = {
        method: request.method,
        url: pathname + search,
        headers,
        sent: 0,
        ended: false,
      };
      const whole: Seen = { ...note, body: new Uint8Array() };
      seen.push(whole);
      if (pathname.endsWith('/socket')) {
        const protocol = headers['sec-websocket-protocol']?.split(',')[0]?.trim();
        const options = {
          data: { note: whole },
          ...(protocol && { headers: { 'Sec-WebSocket-Protocol': protocol } }),
        };
        if (server.upgrade(request, options)) return undefined;
      }
      request.signal.addEventListener('abort', () => {
        whole.ended = true;
      });
      whole.body = new Uint8Array(await request.arrayBuffer());
      const stream = (next: () => Promise<string | Uint8Array | null>, type: string) =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              const chunk = await next();
              if (chunk === null) return controller.close();
              whole.sent++;
              controller.enqueue(
                typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk,
              );
            },
            cancel() {
              whole.ended = true;
            },
          }),
          { headers: { 'Content-Type': type } },
        );
      switch (pathname) {
        case '/redirect':
          return new Response(null, { status: 302, headers: { Location: 'http://10.0.0.1/' } });
        case '/moved/303':
        case '/moved/307':
          // With its whole address, as many servers do.
          return new Response(null, {
            status: Number(pathname.slice(-3)),
            headers: { Location: new URL('/there', request.url).href },
          });
        case '/round':
          return new Response(null, { status: 302, headers: { Location: '/round' } });
        case '/empty':
          return new Response(null, { status: 204 });
        case '/packed':
          return new Response(Bun.gzipSync('unpacked'), {
            headers: { 'Content-Encoding': 'gzip' },
          });
        case '/big-head':
          return new Response('', { headers: { 'X-Big': 'x'.repeat(70_000) } });
        case '/ticks':
          return stream(async () => {
            if (whole.sent) await Bun.sleep(20);
            return `tick ${whole.sent}\n`;
          }, 'application/x-ndjson');
        case '/big': {
          const chunk = new Uint8Array(65_536).fill(7);
          return stream(async () => (whole.sent < 1600 ? chunk : null), 'application/octet-stream');
        }
        case '/never':
          await Bun.sleep(30_000);
          return new Response('late');
        default:
          return Response.json({ path: pathname, body: text.decode(whole.body) });
      }
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      backpressureLimit: 1024 * 1024 * 1024,
      message(socket, message) {
        if (message === 'bye') socket.close(4001, 'as asked');
        else if (message === 'flood') {
          for (let i = 0; i < 200; i++) socket.send(new Uint8Array(100_000).fill(i));
        } else if (message === 'too much') socket.send(new Uint8Array(16 * 1024 * 1024 + 1));
        else socket.send(message);
      },
      close(_, code, reason) {
        sockets.push(`${code} ${reason}`);
      },
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, seen, sockets, stop: () => server.stop(true) };
}

export interface Got {
  type: FrameType;
  payload: Uint8Array;
}

/** The app's side: it shakes hands, opens streams and keeps what comes back. */
export class App {
  readonly #handshake;
  readonly #send: (message: Uint8Array) => void;
  readonly got = new Map<number, Got[]>();
  readonly #waiting = new Set<() => void>();
  /** False makes it a reader that stops. */
  reads = true;
  ended = false;
  mux!: Mux;

  constructor(link: LinkEntry, homeId: Uint8Array, send: (message: Uint8Array) => void) {
    this.#send = send;
    this.#handshake = noise.initiator(bytesOf(link.key), linkPrologue(homeId, bytesOf(link.id)));
    send(Uint8Array.of(...bytesOf(link.id), ...this.#handshake.write()));
  }

  receive(message: Uint8Array) {
    if (this.mux) return this.mux.receive(message);
    this.#handshake.read(message);
    this.mux = new Mux({
      channel: this.#handshake.finish(),
      send: this.#send,
      onStranger: (type, stream, payload) => this.#keep(type, stream, payload),
      onEnd: () => {
        this.ended = true;
        this.#wake();
      },
    });
    this.#wake();
  }

  closed(): void {
    this.mux?.end();
    this.ended = true;
    this.#wake();
  }

  #keep(type: FrameType, stream: number, payload: Uint8Array): void {
    this.got.set(stream, [...(this.got.get(stream) ?? []), { type, payload: payload.slice() }]);
    if (this.reads && (type === Frame.DATA || type === Frame.WS_DATA)) {
      this.mux.took(stream, payload.length);
    }
    this.#wake();
  }

  #wake(): void {
    for (const wake of this.#waiting) wake();
    this.#waiting.clear();
  }

  async until(done: () => boolean): Promise<void> {
    const limit = Date.now() + 4000;
    while (!done()) {
      if (Date.now() > limit) throw new Error('It never happened');
      await Promise.race([
        new Promise<void>((resolve) => this.#waiting.add(resolve)),
        Bun.sleep(100),
      ]);
    }
  }

  start(type: FrameType, stream: number, value: unknown): void {
    this.mux.add(stream, {
      frame: (kind, payload) => this.#keep(kind, stream, payload),
      lost: () => {},
    });
    this.mux.post(type, stream, writeJson(value));
  }

  async request(stream: number, open: Partial<Open>, body?: Uint8Array): Promise<void> {
    this.start(Frame.OPEN, stream, {
      service: 's',
      method: 'GET',
      path: '/',
      headers: [],
      ...open,
    });
    if (body) await this.mux.data(Frame.DATA, stream, body);
    this.mux.post(Frame.END, stream);
  }

  socket(stream: number, protocols: string[] = [], path = '/socket'): void {
    this.start(Frame.WS_OPEN, stream, { service: 's', path, protocols });
  }

  say(stream: number, message: string | Uint8Array): Promise<boolean> {
    const binary = typeof message !== 'string';
    const content = binary ? message : new TextEncoder().encode(message);
    return this.mux.data(
      Frame.WS_DATA,
      stream,
      content,
      (last) => (binary ? SocketFlag.BINARY : 0) | (last ? SocketFlag.LAST : 0),
    );
  }

  types = (stream: number) => (this.got.get(stream) ?? []).map(({ type }) => type);
  has = (stream: number, type: FrameType) => this.types(stream).includes(type);

  json(stream: number, type: FrameType): unknown {
    const found = this.got.get(stream)?.find((got) => got.type === type);
    return found && JSON.parse(text.decode(found.payload));
  }

  content = (stream: number) =>
    Buffer.concat(
      (this.got.get(stream) ?? []).filter(({ type }) => type === Frame.DATA).map((g) => g.payload),
    );

  /** Whole messages of a WebSocket. */
  messages(stream: number): (string | Uint8Array)[] {
    const whole: (string | Uint8Array)[] = [];
    let parts: Uint8Array[] = [];
    for (const { type, payload } of this.got.get(stream) ?? []) {
      if (type !== Frame.WS_DATA) continue;
      parts.push(payload.subarray(1));
      const flags = payload[0] ?? 0;
      if (!(flags & SocketFlag.LAST)) continue;
      const message = Buffer.concat(parts);
      whole.push(flags & SocketFlag.BINARY ? new Uint8Array(message) : message.toString());
      parts = [];
    }
    return whole;
  }

  /** The whole answer to a request that is through. */
  async answer(stream: number) {
    await this.until(() => this.has(stream, Frame.END) || this.has(stream, Frame.ERROR));
    const { status, headers } = (this.json(stream, Frame.HEAD) ?? {}) as {
      status?: number;
      headers?: [string, string][];
    };
    return {
      status,
      headers: Object.fromEntries(headers ?? []),
      text: this.content(stream).toString(),
      error: (this.json(stream, Frame.ERROR) as { code: string } | undefined)?.code,
    };
  }
}
