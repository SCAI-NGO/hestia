// SPDX-License-Identifier: Apache-2.0
import {
  Failure,
  Frame,
  type FrameType,
  Head,
  linkLimits,
  readJson,
  type StreamHandler,
  writeJson,
} from 'hestia-protocol';
import { HestiaError } from '../http.ts';
import { type LinkConnection, notLinked } from './connection.ts';

/** What `fetch` is expected to throw when there is no answer. The HestiaError is its `cause`. */
export function asTypeError(error: unknown): unknown {
  return error instanceof HestiaError ? new TypeError(error.message, { cause: error }) : error;
}

const brokenOff = () => new HestiaError('unreachable', 'The connection to your home broke off.');

export function failureOf(payload: Uint8Array, name: string): HestiaError {
  switch (readJson(Failure, payload).code) {
    case 'not_linked':
      return notLinked();
    case 'service_unreachable':
      return new HestiaError('unreachable', `At home, "${name}" does not answer. Is it running?`);
    case 'too_large':
      return new HestiaError('too_large', 'This is too much at once.');
    case 'too_many':
      return new HestiaError('refused', 'Too many requests at the same time.');
    case 'bad_request':
      return new HestiaError('refused', 'The program at home cannot send this request.');
  }
}

/** Resolves with the connection, or throws the reason as soon as the app gives up. */
async function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop);
  });
  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export interface Reached {
  readonly id: string;
  readonly name: string;
  /** Without a slash at its end. */
  readonly url: string;
}

/** The path below the service. The app's libraries were given `service.url`, and nothing else is behind this. */
export function pathIn(service: Reached, address: string): string {
  const url = new URL(address);
  if (url.host !== new URL(service.url).host) {
    throw new HestiaError(
      'refused',
      `This reaches "${service.name}" only. Its addresses begin with ${service.url}.`,
    );
  }
  return url.pathname + url.search;
}

const followsAtMost = 5;

/** A `fetch` that asks a service at home. */
export function fetchOf(service: Reached, connect: () => Promise<LinkConnection>): typeof fetch {
  const ask = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const { signal, redirect } = request;
    let { method } = request;
    let path = pathIn(service, request.url);
    let headers = [...request.headers];
    let body: Uint8Array | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      body = new Uint8Array(await request.arrayBuffer());
      if (body.length > linkLimits.bodyBytes) {
        throw new HestiaError('too_large', 'A request to your home can hold 64 MiB at most.');
      }
    }
    for (let followed = 0; ; followed++) {
      const connection = await unlessAborted(connect(), signal);
      const open = writeJson({ service: service.id, method, path, headers });
      if (open.length > linkLimits.headBytes) {
        throw new HestiaError('too_large', 'The headers of this request are too long.');
      }
      const call = new Call(connection, service, signal);
      const response = await call.run(open, body, service.url + path);
      const { status } = response;
      const place = status >= 300 && status < 400 && response.headers.get('Location');
      if (!place || redirect === 'manual') return response;
      // Elsewhere is not behind this link. What to do about it is up to the app.
      if (redirect !== 'error' && !place.startsWith('/')) return response;
      void response.body?.cancel();
      if (redirect === 'error' || followed === followsAtMost) {
        throw new HestiaError('refused', `"${service.name}" sends this request elsewhere.`);
      }
      // As the standard has it.
      const becomesGet = status === 303 ? method !== 'HEAD' : status < 303 && method === 'POST';
      if (becomesGet) {
        method = 'GET';
        body = undefined;
        headers = headers.filter(([name]) => !/^content-/i.test(name));
      }
      path = place.split('#', 1)[0] ?? '/';
    }
  };
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    ask(input, init).catch((error) => {
      throw asTypeError(error);
    })) as typeof fetch;
}

/** One request and its answer. */
class Call implements StreamHandler {
  readonly #connection: LinkConnection;
  readonly #service: Reached;
  readonly #signal: AbortSignal;
  readonly #stream: number;
  readonly #chunks: Uint8Array<ArrayBuffer>[] = [];
  #answer: { resolve: (response: Response) => void; reject: (reason: unknown) => void } | undefined;
  #url = '';
  /** The app is waiting for the next piece. */
  #wanted: (() => void) | undefined;
  #over = false;
  #error: unknown;

  constructor(connection: LinkConnection, service: Reached, signal: AbortSignal) {
    this.#connection = connection;
    this.#service = service;
    this.#signal = signal;
    this.#stream = connection.add(this);
  }

  run(open: Uint8Array, body: Uint8Array | undefined, url: string): Promise<Response> {
    this.#url = url;
    this.#signal.addEventListener('abort', this.#giveUp);
    const { mux } = this.#connection;
    mux.post(Frame.OPEN, this.#stream, open);
    void (async () => {
      if (body?.length && !(await mux.data(Frame.DATA, this.#stream, body))) return;
      mux.post(Frame.END, this.#stream);
    })();
    return new Promise((resolve, reject) => {
      this.#answer = { resolve, reject };
    });
  }

  frame(type: FrameType, payload: Uint8Array): void {
    if (type === Frame.HEAD && this.#answer) this.#begin(readJson(Head, payload));
    else if (type === Frame.DATA && !this.#answer) {
      this.#chunks.push(payload.slice());
      this.#wake();
    } else if (type === Frame.END && !this.#answer) this.#finish();
    else if (type === Frame.ERROR) {
      this.#finish(asTypeError(failureOf(payload, this.#service.name)));
    } else throw new Error('Not now');
  }

  lost(): void {
    this.#finish(asTypeError(brokenOff()));
  }

  readonly #giveUp = () => {
    this.#connection.mux.post(Frame.ABORT, this.#stream);
    this.#chunks.length = 0;
    this.#finish(this.#signal.reason);
  };

  #begin({ status, headers }: Head): void {
    const answer = this.#answer;
    this.#answer = undefined;
    const hasBody = status !== 204 && status !== 205 && status !== 304;
    const response = new Response(hasBody ? this.#body() : null, { status, headers });
    Object.defineProperty(response, 'url', { value: this.#url });
    answer?.resolve(response);
  }

  /** Nothing is taken before the app reads, so that a slow reader slows down the service. */
  #body(): ReadableStream<Uint8Array> {
    return new ReadableStream(
      {
        pull: async (controller) => {
          while (this.#chunks.length === 0 && !this.#over) {
            await new Promise<void>((resolve) => {
              this.#wanted = resolve;
            });
          }
          const chunk = this.#chunks.shift();
          if (chunk) {
            controller.enqueue(chunk);
            this.#connection.mux.took(this.#stream, chunk.length);
          } else if (this.#error !== undefined) controller.error(this.#error);
          else controller.close();
        },
        cancel: () => {
          if (this.#over) return;
          this.#connection.mux.post(Frame.ABORT, this.#stream);
          this.#finish();
        },
      },
      { highWaterMark: 0 },
    );
  }

  #finish(error?: unknown): void {
    if (this.#over) return;
    this.#over = true;
    this.#error = error;
    this.#signal.removeEventListener('abort', this.#giveUp);
    this.#connection.drop(this.#stream);
    this.#answer?.reject(error);
    this.#answer = undefined;
    this.#wake();
  }

  #wake(): void {
    this.#wanted?.();
    this.#wanted = undefined;
  }
}
