// SPDX-License-Identifier: Apache-2.0
// The far side: takes frames, calls the listed local service, sends the answer back as it comes.
import { F, frame, parse, str, WINDOW } from './bridge.ts';

interface Call {
  body: Uint8Array[];
  open: { service: string; method: string; path: string; headers: [string, string][] };
  abort: AbortController;
  credit: number;
  wake?: () => void;
}
const hopByHop = ['connection', 'host', 'content-length', 'accept-encoding', 'transfer-encoding', 'origin', 'referer'];

export function sidecar(services: Record<string, string>) {
  const server = Bun.serve<Map<number, Call>, never>({
    port: 0,
    fetch: (req, s) => (s.upgrade(req, { data: new Map() }) ? undefined : new Response('no', { status: 400 })),
    websocket: {
      maxPayloadLength: 1 << 20,
      close(ws) {
        for (const call of ws.data.values()) call.abort.abort();
      },
      message(ws, message) {
        const { type, id, payload } = parse(message as unknown as Uint8Array);
        const call = ws.data.get(id);
        if (type === F.OPEN)
          ws.data.set(id, { open: JSON.parse(str(payload)), body: [], abort: new AbortController(), credit: WINDOW });
        else if (!call) return;
        else if (type === F.DATA) call.body.push(payload.slice());
        else if (type === F.CREDIT) {
          call.credit += new DataView(payload.buffer, payload.byteOffset).getUint32(0);
          call.wake?.();
        } else if (type === F.ABORT) {
          call.abort.abort();
          call.wake?.();
          ws.data.delete(id);
        } else if (type === F.END) void run(id, call);

        async function run(id: number, { open, body, abort }: Call) {
          const call = ws.data.get(id)!;
          try {
            const base = services[open.service];
            if (!base) throw new Error('service not linked');
            const response = await fetch(base + open.path, {
              method: open.method,
              headers: open.headers.filter(([k]) => !hopByHop.includes(k)),
              ...(body.length > 0 && { body: Buffer.concat(body) }),
              redirect: 'manual',
              signal: abort.signal,
              decompress: false,
            } as RequestInit);
            ws.send(frame(F.HEAD, id, JSON.stringify({ status: response.status, headers: [...response.headers].filter(([k]) => !hopByHop.includes(k)) })));
            for await (const chunk of response.body ?? []) {
              for (let i = 0; i < chunk.length; i += 65536) {
                const part = chunk.subarray(i, i + 65536);
                while (call.credit < part.length && !abort.signal.aborted)
                  await new Promise<void>((ok) => {
                    call.wake = ok;
                  });
                if (abort.signal.aborted) return;
                call.credit -= part.length;
                ws.send(frame(F.DATA, id, part));
              }
            }
            ws.send(frame(F.END, id));
          } catch (error) {
            if (!abort.signal.aborted) ws.send(frame(F.ERROR, id, String((error as Error).message)));
          } finally {
            ws.data.delete(id);
          }
        }
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
