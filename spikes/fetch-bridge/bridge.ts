// SPDX-License-Identifier: Apache-2.0
// The app's side: a fetch whose requests travel as frames over one WebSocket.
// Frame: 1 byte type, 4 bytes stream id, payload.
export const F = { OPEN: 1, HEAD: 2, DATA: 3, END: 4, ABORT: 5, ERROR: 6, CREDIT: 7 } as const;
/** Bytes a sender may have under way per stream before the reader has taken them. */
export const WINDOW = 256 * 1024;
const text = new TextEncoder();
const plain = new TextDecoder();

export function frame(type: number, id: number, payload: Uint8Array | string = ''): Uint8Array {
  const body = typeof payload === 'string' ? text.encode(payload) : payload;
  const out = new Uint8Array(5 + body.length);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, id);
  out.set(body, 5);
  return out;
}
export function parse(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { type: view.getUint8(0), id: view.getUint32(1), payload: data.subarray(5) };
}
export const str = (b: Uint8Array) => plain.decode(b);

interface Pending {
  head(status: number, headers: [string, string][]): void;
  data(chunk: Uint8Array): void;
  end(): void;
  fail(reason: unknown): void;
}

export async function connect(url: string) {
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  await new Promise<void>((ok, no) => {
    socket.onopen = () => ok();
    socket.onerror = () => no(new Error('no connection'));
  });
  const pending = new Map<number, Pending>();
  let next = 1;
  socket.onmessage = (event) => {
    const { type, id, payload } = parse(new Uint8Array(event.data as ArrayBuffer));
    const p = pending.get(id);
    if (!p) return; // already cancelled here
    if (type === F.HEAD) {
      const { status, headers } = JSON.parse(str(payload));
      p.head(status, headers);
    } else if (type === F.DATA) p.data(payload);
    else if (type === F.END) p.end();
    else if (type === F.ERROR) p.fail(new TypeError(`fetch failed: ${str(payload)}`));
  };
  socket.onclose = () => {
    for (const p of [...pending.values()]) p.fail(new TypeError('fetch failed: link closed'));
  };

  function fetchFor(service: string): typeof fetch {
    const bridged = async (input: string | URL | Request, init?: RequestInit) => {
      // Request normalises every way of calling fetch: URL, Request, FormData, headers in any shape. A stream as a
      // body needs `duplex`, which callers written for browsers do not pass.
      const streaming = init?.body instanceof ReadableStream;
      const request = new Request(input, streaming ? ({ ...init, duplex: 'half' } as RequestInit) : init);
      const signal = init?.signal ?? request.signal;
      signal.throwIfAborted();
      // Read whole: Firefox has no request streams, and the libraries send small JSON.
      const body = new Uint8Array(await request.arrayBuffer());
      signal.throwIfAborted();
      const url = new URL(request.url);
      const id = next++;

      return await new Promise<Response>((resolve, reject) => {
        let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
        const done = () => {
          pending.delete(id);
          signal.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
          socket.send(frame(F.ABORT, id));
          done();
          reject(signal.reason);
          stream?.error(signal.reason);
        };
        signal.addEventListener('abort', onAbort);
        pending.set(id, {
          head(status, headers) {
            const empty = request.method === 'HEAD' || [101, 204, 205, 304].includes(status);
            const readable = new ReadableStream<Uint8Array>(
              {
                start: (c) => {
                  stream = c;
                },
                cancel: () => {
                  socket.send(frame(F.ABORT, id));
                  done();
                },
              },
              // Counts bytes, so the credit given back follows what the reader really took.
              { highWaterMark: 0, size: (c) => c?.byteLength ?? 0 },
            );
            const counted = empty
              ? null
              : readable.pipeThrough(
                  new TransformStream<Uint8Array, Uint8Array>(
                    {
                      transform(chunk, c) {
                        const credit = new Uint8Array(4);
                        new DataView(credit.buffer).setUint32(0, chunk.byteLength);
                        socket.send(frame(F.CREDIT, id, credit));
                        c.enqueue(chunk);
                      },
                    },
                    undefined,
                    { highWaterMark: 0 },
                  ),
                );
            const response = new Response(counted, { status, headers });
            // A constructed Response has an empty url; some libraries read it.
            Object.defineProperty(response, 'url', { value: request.url });
            resolve(response);
          },
          data: (chunk) => stream?.enqueue(chunk.slice()),
          end() {
            done();
            try {
              stream?.close();
            } catch {} // no body, or cancelled
          },
          fail(reason) {
            done();
            reject(reason);
            stream?.error(reason);
          },
        });
        const open = { service, method: request.method, path: url.pathname + url.search, headers: [...request.headers] };
        socket.send(frame(F.OPEN, id, JSON.stringify(open)));
        for (let i = 0; i < body.length; i += 65536) socket.send(frame(F.DATA, id, body.subarray(i, i + 65536)));
        socket.send(frame(F.END, id));
      });
    };
    return bridged as typeof fetch;
  }
  return { fetchFor, close: () => socket.close(), open: () => pending.size };
}
