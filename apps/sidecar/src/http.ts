// SPDX-License-Identifier: AGPL-3.0-only
import { type Forwarder, NotAllowed, passBack, passOn } from 'hestia-net';
import {
  type Failure,
  Frame,
  type FrameType,
  framePayloadBytes,
  linkLimits,
  type Mux,
  type Open,
  paddedLength,
  type StreamHandler,
  type TargetOpen,
  writeJson,
} from 'hestia-protocol';
import { answerHeaders, requestHeaders, resolveIn, type ServiceEntry } from './services.ts';

/** How many bytes from apps this program holds at once, for all of them together. */
export class Budget {
  left = 256 * 1024 * 1024;
}

/** What one app has sent and nobody has taken yet. */
export class Held {
  readonly #budget: Budget;
  #parts: Uint8Array[] = [];
  #cost = 0;
  /** Without what each part costs by itself. */
  size = 0;

  constructor(budget: Budget) {
    this.#budget = budget;
  }

  /** False if it is too much for all apps together. */
  add(part: Uint8Array): boolean {
    // As it came over the wire: a million parts of one byte take far more memory than one million bytes.
    const cost = paddedLength(part.length);
    this.#cost += cost;
    this.#budget.left -= cost;
    this.size += part.length;
    this.#parts.push(part);
    return this.#budget.left >= 0;
  }

  whole(): Buffer<ArrayBuffer> {
    return Buffer.concat(this.#parts);
  }

  release(): void {
    this.#budget.left += this.#cost;
    this.#cost = 0;
    this.size = 0;
    this.#parts = [];
  }
}

/** Says why a stream failed, and forgets it. */
export function fail(mux: Mux, stream: number, code: Failure['code']): void {
  mux.post(Frame.ERROR, stream, writeJson({ code }));
  mux.drop(stream);
}

export interface Answer {
  status: number;
  headers: [string, string][];
  body: ReadableStream<Uint8Array> | null;
}
/** Sends a request where it has to go. Throws a `Failed`; anything else counts as "does not answer". */
export type Send = (body: Buffer<ArrayBuffer> | null, signal: AbortSignal) => Promise<Answer>;

export class Failed extends Error {
  readonly code: Failure['code'];

  constructor(code: Failure['code']) {
    super(code);
    this.code = code;
  }
}

const badRequest = () => new Failed('bad_request');
/** Throws a `Failed` for a method nobody may use, or for what cannot be a header. */
function checked<T>(method: string, headers: () => T): T {
  if (method === 'CONNECT' || method === 'TRACE') throw badRequest();
  try {
    return headers();
  } catch {
    throw badRequest();
  }
}

/** Passed on, any other would end everything the app does on this line. */
const isStatus = (status: number) => status >= 200 && status <= 599;

/** To a service at home. */
export function toService(service: ServiceEntry, { method, path, headers }: Open): Send {
  return async (body, signal) => {
    const url = resolveIn(service.address, path);
    if (!url) throw badRequest();
    const answer = await fetch(url, {
      method,
      headers: checked(method, () => requestHeaders(service, headers)),
      body,
      // The app decides: what lies there may be none of its business, and this program must not look for it.
      redirect: 'manual',
      signal,
      // A model may think for longer than Bun would wait.
      ...{ timeout: false },
    });
    const { status } = answer;
    if (!isStatus(status)) throw new Failed('service_unreachable');
    return {
      status,
      headers: answerHeaders(answer.headers, url, service.address),
      body: answer.body,
    };
  };
}

/** To an address on the internet that the link's owner has approved. */
export function toTarget(
  forwarder: Pick<Forwarder, 'forward'>,
  url: URL,
  { method, headers }: TargetOpen,
): Send {
  return async (body, signal) => {
    const passed = checked(method, () => passOn(headers));
    const answer = await forwarder
      .forward({ url, method, headers: passed, body, signal })
      .catch((error) => {
        throw new Failed(error instanceof NotAllowed ? 'target_blocked' : 'target_unreachable');
      });
    if (!isStatus(answer.status)) throw new Failed('target_unreachable');
    return { status: answer.status, headers: passBack(answer.headers), body: answer.body };
  };
}

/**
 * One request of an app. The body is collected first: sent piece by piece it would have no length, which many small
 * servers cannot take. The answer goes back as it comes.
 */
export class Request implements StreamHandler {
  readonly #mux: Mux;
  readonly #stream: number;
  readonly #send: Send;
  readonly #hasBody: boolean;
  readonly #held: Held;
  readonly #abort = new AbortController();
  #sent = false;

  constructor(mux: Mux, stream: number, method: string, send: Send, budget: Budget) {
    this.#mux = mux;
    this.#stream = stream;
    this.#hasBody = method !== 'GET' && method !== 'HEAD';
    this.#send = send;
    this.#held = new Held(budget);
  }

  frame(type: FrameType, payload: Uint8Array): void {
    if (type === Frame.ABORT) {
      this.#mux.drop(this.#stream);
      this.lost();
    } else if (type === Frame.DATA && !this.#sent) {
      this.#mux.took(this.#stream, payload.length);
      const fits = this.#held.add(payload.slice());
      if (!fits || this.#held.size > linkLimits.bodyBytes) {
        this.lost();
        fail(this.#mux, this.#stream, 'too_large');
      }
    } else if (type === Frame.END && !this.#sent) {
      this.#sent = true;
      void this.#run();
    } else throw new Error('Not now');
  }

  lost(): void {
    this.#abort.abort();
    this.#held.release();
  }

  async #run(): Promise<void> {
    const body = this.#hasBody && this.#held.size > 0 ? this.#held.whole() : null;
    try {
      const answer = await this.#send(body, this.#abort.signal);
      this.#held.release();
      const head = writeJson({ status: answer.status, headers: answer.headers });
      if (head.length > Math.min(linkLimits.headBytes, framePayloadBytes)) {
        this.#abort.abort();
        return fail(this.#mux, this.#stream, 'too_large');
      }
      if (this.#abort.signal.aborted) return;
      this.#mux.post(Frame.HEAD, this.#stream, head);
      for await (const chunk of answer.body ?? []) {
        if (!(await this.#mux.data(Frame.DATA, this.#stream, chunk))) return this.#abort.abort();
      }
      this.#mux.post(Frame.END, this.#stream);
      this.#mux.drop(this.#stream);
    } catch (error) {
      this.#held.release();
      if (this.#abort.signal.aborted) return;
      // Also ends an answer that has begun and is of no use.
      this.#abort.abort();
      fail(this.#mux, this.#stream, error instanceof Failed ? error.code : 'service_unreachable');
    }
  }
}
