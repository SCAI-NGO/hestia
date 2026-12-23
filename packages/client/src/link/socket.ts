// SPDX-License-Identifier: Apache-2.0
import {
  Frame,
  type FrameType,
  linkLimits,
  readJson,
  SocketClose,
  SocketFlag,
  SocketReady,
  type StreamHandler,
  writeJson,
} from 'hestia-protocol';
import type { LinkConnection } from './connection.ts';
import { failureOf, pathIn, type Reached } from './fetch.ts';

const states = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 } as const;
type Data = string | ArrayBufferLike | Blob | ArrayBufferView;
type Handler<E extends Event> = ((event: E) => unknown) | null;

/** A `WebSocket` that asks a service at home, made for that one service. It behaves as the standard class does. */
export function webSocketOf(
  service: Reached,
  connect: () => Promise<LinkConnection>,
): typeof WebSocket {
  class LinkedWebSocket extends LinkSocket {
    constructor(url: string | URL, protocols: string | string[] = []) {
      super(service, connect, url, [protocols].flat());
    }
  }
  Object.assign(LinkedWebSocket, states);
  return LinkedWebSocket as unknown as typeof WebSocket;
}

class LinkSocket extends EventTarget implements StreamHandler {
  readonly CONNECTING = states.CONNECTING;
  readonly OPEN = states.OPEN;
  readonly CLOSING = states.CLOSING;
  readonly CLOSED = states.CLOSED;
  readonly url: string;
  readonly extensions = '';
  protocol = '';
  binaryType: BinaryType = 'blob';
  readyState: number = states.CONNECTING;
  bufferedAmount = 0;
  onopen: Handler<Event> = null;
  onmessage: Handler<MessageEvent> = null;
  onerror: Handler<Event> = null;
  onclose: Handler<CloseEvent> = null;

  readonly #service: Reached;
  #connection: LinkConnection | undefined;
  #stream = 0;
  #parts: Uint8Array[] = [];
  #size = 0;
  /** What the app has sent, in order. A Blob takes a moment to read. */
  #sending: Promise<unknown> = Promise.resolve();

  constructor(
    service: Reached,
    connect: () => Promise<LinkConnection>,
    url: string | URL,
    protocols: string[],
  ) {
    super();
    this.#service = service;
    const address = URL.canParse(String(url)) ? new URL(url) : null;
    if (!address || !/^(ws|http)s?:$/.test(address.protocol) || address.hash) {
      throw new DOMException(`"${url}" is no address for a WebSocket.`, 'SyntaxError');
    }
    if (new Set(protocols).size !== protocols.length) {
      throw new DOMException('A protocol is named twice.', 'SyntaxError');
    }
    const path = pathIn(service, address.href);
    address.protocol = 'wss:';
    this.url = address.href;
    void this.#open(connect, path, protocols);
  }

  send(data: Data) {
    if (this.readyState === states.CONNECTING) {
      throw new DOMException('It is not open yet.', 'InvalidStateError');
    }
    const text = typeof data === 'string';
    const content = text ? new TextEncoder().encode(data) : data;
    const size = content instanceof Blob ? content.size : content.byteLength;
    this.bufferedAmount += size;
    if (this.readyState !== states.OPEN) return;
    if (size > linkLimits.socketMessageBytes) return this.#fail('A message holds 16 MiB at most.');
    // Copied now: the app may go on using its buffer.
    const whole = content instanceof Blob ? content : bytesOf(content);
    this.#sending = this.#sending.then(async () => {
      const bytes = whole instanceof Blob ? new Uint8Array(await whole.arrayBuffer()) : whole;
      const kind = text ? 0 : SocketFlag.BINARY;
      const sent = await this.#connection?.mux.data(
        Frame.WS_DATA,
        this.#stream,
        bytes,
        (last) => kind | (last ? SocketFlag.LAST : 0),
      );
      if (sent) this.bufferedAmount -= size;
    });
  }

  close(code?: number, reason = '') {
    if (code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999)) {
      throw new DOMException('The code must be 1000, or 3000 to 4999.', 'InvalidAccessError');
    }
    if (new TextEncoder().encode(reason).length > 123) {
      throw new DOMException('The reason is too long.', 'SyntaxError');
    }
    if (this.readyState >= states.CLOSING) return;
    if (this.readyState === states.CONNECTING) return this.#fail('Closed before it was open.');
    this.readyState = states.CLOSING;
    void this.#sending.then(() => {
      const message = writeJson({ code: code ?? 1005, reason });
      this.#connection?.mux.post(Frame.WS_CLOSE, this.#stream, message);
    });
  }

  frame(type: FrameType, payload: Uint8Array): void {
    if (type === Frame.WS_READY && this.readyState === states.CONNECTING) {
      this.protocol = readJson(SocketReady, payload).protocol;
      this.readyState = states.OPEN;
      this.#tell(new Event('open'), this.onopen);
    } else if (type === Frame.WS_DATA && this.readyState !== states.CONNECTING) {
      this.#take(payload);
    } else if (type === Frame.WS_CLOSE) {
      const { code, reason } = readJson(SocketClose, payload);
      this.#end(code, reason, code !== 1006);
    } else if (type === Frame.ERROR) this.#fail(failureOf(payload, this.#service.name).message);
    else throw new Error('Not now');
  }

  lost(): void {
    this.#end(1006, '', false);
  }

  async #open(connect: () => Promise<LinkConnection>, path: string, protocols: string[]) {
    try {
      const connection = await connect();
      if (this.readyState !== states.CONNECTING) return;
      this.#connection = connection;
      this.#stream = connection.add(this);
      const open = writeJson({ service: this.#service.id, path, protocols });
      connection.mux.post(Frame.WS_OPEN, this.#stream, open);
    } catch {
      this.#fail('There is no connection to your home.');
    }
  }

  #take(payload: Uint8Array) {
    this.#connection?.mux.took(this.#stream, payload.length);
    const flags = payload[0] ?? 0;
    this.#parts.push(payload.slice(1));
    this.#size += payload.length - 1;
    if (this.#size > linkLimits.socketMessageBytes) return this.#fail('A message was too long.');
    if (!(flags & SocketFlag.LAST)) return;
    const whole = new Uint8Array(this.#size);
    let at = 0;
    for (const part of this.#parts) {
      whole.set(part, at);
      at += part.length;
    }
    this.#parts = [];
    this.#size = 0;
    if (this.readyState !== states.OPEN) return;
    let data: string | Blob | ArrayBuffer = whole.buffer;
    if (!(flags & SocketFlag.BINARY)) data = new TextDecoder().decode(whole);
    else if (this.binaryType === 'blob') data = new Blob([whole]);
    const { origin } = new URL(this.url);
    this.#tell(new MessageEvent('message', { data, origin }), this.onmessage);
  }

  /** The standard tells a page nothing about why, so the reason is for the console only. */
  #fail(reason: string): void {
    if (this.readyState === states.CLOSED) return;
    this.#connection?.mux.post(Frame.ABORT, this.#stream);
    this.readyState = states.CLOSING;
    // Not before the app has had a chance to listen.
    queueMicrotask(() => {
      if (this.readyState === states.CLOSED) return;
      const error = Object.assign(new Event('error'), { message: reason });
      this.#tell(error, this.onerror);
      this.#end(1006, '', false);
    });
  }

  #end(code: number, reason: string, wasClean: boolean): void {
    if (this.readyState === states.CLOSED) return;
    this.readyState = states.CLOSED;
    this.#connection?.drop(this.#stream);
    this.#tell(new CloseEvent('close', { code, reason, wasClean }), this.onclose);
  }

  #tell<E extends Event>(event: E, handler: Handler<E>): void {
    try {
      handler?.call(this, event);
    } catch (error) {
      // The app's own mistake, which must not end the connection of all others.
      reportError(error);
    }
    this.dispatchEvent(event);
  }
}

function bytesOf(data: ArrayBufferLike | ArrayBufferView | Uint8Array): Uint8Array {
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
    : new Uint8Array(data).slice();
}
