// SPDX-License-Identifier: AGPL-3.0-only
import {
  Frame,
  type FrameType,
  linkLimits,
  type Mux,
  readJson,
  SocketClose,
  SocketFlag,
  type SocketOpen,
  type StreamHandler,
  writeJson,
} from 'hestia-protocol';
import { type Budget, fail, Held } from './http.ts';
import { resolveIn, type ServiceEntry } from './services.ts';

/** What may wait for the app before the service is held back. */
const waits = 1024 * 1024;
const closingMs = 5000;

/** One WebSocket of an app to a service. Messages keep their borders and their kind. */
export class Socket implements StreamHandler {
  readonly #mux: Mux;
  readonly #stream: number;
  readonly #socket: ServiceSocket | undefined;
  /** The parts of a message that has not ended yet. */
  readonly #held: Held;
  /** Messages to the app, one after the other. */
  #sending: Promise<unknown> = Promise.resolve();
  #waiting = 0;
  #ready = false;
  #over = false;
  #closing: ReturnType<typeof setTimeout> | undefined;

  constructor(
    mux: Mux,
    stream: number,
    service: ServiceEntry,
    { path, protocols }: SocketOpen,
    budget: Budget,
  ) {
    this.#mux = mux;
    this.#held = new Held(budget);
    this.#stream = stream;
    const url = resolveIn(service.address, path);
    try {
      if (!url) throw new Error();
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      this.#socket = connect(url, protocols, service.header);
    } catch {
      // The stream is added after this, so not before the next turn.
      queueMicrotask(() => this.#fail('bad_request'));
      return;
    }
    this.#socket.binaryType = 'arraybuffer';
    this.#socket.onopen = () => {
      this.#ready = true;
      this.#mux.post(
        Frame.WS_READY,
        this.#stream,
        writeJson({ protocol: this.#socket?.protocol ?? '' }),
      );
    };
    this.#socket.onmessage = ({ data }) => this.#fromService(data);
    this.#socket.onclose = ({ code, reason }) => void this.#closed(code, reason);
  }

  frame(type: FrameType, payload: Uint8Array) {
    if (type === Frame.ABORT) {
      this.#mux.drop(this.#stream);
      this.lost();
    } else if (type === Frame.WS_DATA && this.#ready) this.#fromApp(payload);
    else if (type === Frame.WS_CLOSE && this.#ready) this.#close(readJson(SocketClose, payload));
    else throw new Error('Not now');
  }

  lost(): void {
    this.#over = true;
    this.#held.release();
    clearTimeout(this.#closing);
    this.#socket?.terminate();
  }

  #fromApp(payload: Uint8Array) {
    this.#take(payload.length);
    if (this.#over || this.#closing) return;
    const flags = payload[0] ?? 0;
    const fits = this.#held.add(payload.slice(1));
    if (!fits || this.#held.size > linkLimits.socketMessageBytes) return this.#fail('too_large');
    if (!(flags & SocketFlag.LAST)) return;
    const message = this.#held.whole();
    this.#held.release();
    this.#socket?.send(flags & SocketFlag.BINARY ? message : message.toString('utf8'));
  }

  /** Gives the app credit again once the service has taken what is there. */
  #take(length: number): void {
    if ((this.#socket?.bufferedAmount ?? 0) < waits || this.#over) {
      this.#mux.took(this.#stream, length);
    } else setTimeout(() => this.#take(length), 20);
  }

  #fromService(data: string | ArrayBuffer) {
    if (this.#over) return;
    const message =
      typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    if (message.length > linkLimits.socketMessageBytes) return this.#fail('too_large');
    const kind = typeof data === 'string' ? 0 : SocketFlag.BINARY;
    this.#waiting += message.length;
    if (this.#waiting > waits) this.#socket?.pause();
    this.#sending = this.#sending.then(async () => {
      await this.#mux.data(
        Frame.WS_DATA,
        this.#stream,
        message,
        (last) => kind | (last ? SocketFlag.LAST : 0),
      );
      this.#waiting -= message.length;
      if (this.#waiting <= waits && !this.#over) this.#socket?.resume();
    });
  }

  #close({ code, reason }: SocketClose) {
    if (this.#over || this.#closing) return;
    // Others, such as 1005 for "none given", cannot be sent.
    const sendable = code === 1000 || (code >= 3000 && code <= 4999);
    if (sendable) this.#socket?.close(code, reason);
    else this.#socket?.close();
    this.#closing = setTimeout(() => void this.#closed(1006, ''), closingMs);
  }

  async #closed(code: number, reason: string): Promise<void> {
    clearTimeout(this.#closing);
    if (this.#over) return;
    if (!this.#ready) return this.#fail('service_unreachable');
    // What the service said last comes first.
    await this.#sending;
    if (this.#over) return;
    this.#over = true;
    this.#held.release();
    this.#mux.post(Frame.WS_CLOSE, this.#stream, writeJson({ code, reason }));
    this.#mux.drop(this.#stream);
  }

  #fail(code: Parameters<typeof fail>[2]) {
    if (this.#over) return;
    this.lost();
    fail(this.#mux, this.#stream, code);
  }
}

/** Bun's own WebSocket: it can send headers and be paused, which the standard one cannot. */
type ServiceSocket = WebSocket & { pause(): void; resume(): void; terminate(): void };

function connect(url: URL, protocols: string[], header: ServiceEntry['header']): ServiceSocket {
  const options = {
    protocols,
    headers: header ? { [header.name]: header.value } : {},
    perMessageDeflate: false,
  };
  return new WebSocket(url, options as never) as never;
}
