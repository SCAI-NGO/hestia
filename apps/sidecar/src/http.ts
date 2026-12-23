// SPDX-License-Identifier: AGPL-3.0-only
import {
  type Failure,
  Frame,
  type FrameType,
  framePayloadBytes,
  linkLimits,
  type Mux,
  Open,
  readJson,
  type StreamHandler,
  writeJson,
} from 'hestia-protocol';
import { answerHeaders, requestHeaders, resolveIn, type ServiceEntry } from './services.ts';

/** How many bytes of requests this program holds at once, for all apps together. */
export class Budget {
  left = 256 * 1024 * 1024;
}

/** Says why a stream failed, and forgets it. */
export function fail(mux: Mux, stream: number, code: Failure['code']): void {
  mux.post(Frame.ERROR, stream, writeJson({ code }));
  mux.drop(stream);
}

/**
 * One request of an app. The body is collected first: sent piece by piece it would have no length, which many small
 * servers cannot take. The answer goes back as it comes.
 */
export class Request implements StreamHandler {
  readonly #mux: Mux;
  readonly #stream: number;
  readonly #service: ServiceEntry;
  readonly #open: Open;
  readonly #budget: Budget;
  readonly #abort = new AbortController();
  #body: Uint8Array[] = [];
  #size = 0;
  #sent = false;

  constructor(mux: Mux, stream: number, service: ServiceEntry, open: Open, budget: Budget) {
    this.#mux = mux;
    this.#stream = stream;
    this.#service = service;
    this.#open = open;
    this.#budget = budget;
  }

  frame(type: FrameType, payload: Uint8Array): void {
    if (type === Frame.ABORT) {
      this.#mux.drop(this.#stream);
      this.lost();
    } else if (type === Frame.DATA && !this.#sent) {
      this.#mux.took(this.#stream, payload.length);
      this.#size += payload.length;
      this.#budget.left -= payload.length;
      this.#body.push(payload.slice());
      if (this.#size > linkLimits.bodyBytes || this.#budget.left < 0) {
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
    this.#release();
  }

  #release(): void {
    this.#budget.left += this.#size;
    this.#size = 0;
    this.#body = [];
  }

  async #run(): Promise<void> {
    const { method, path, headers } = this.#open;
    const url = resolveIn(this.#service.address, path);
    let request: RequestInit;
    if (!url) {
      this.#release();
      return fail(this.#mux, this.#stream, 'bad_request');
    }
    try {
      if (method === 'CONNECT' || method === 'TRACE') throw new Error();
      const hasBody = method !== 'GET' && method !== 'HEAD' && this.#size > 0;
      request = {
        method,
        headers: requestHeaders(this.#service, headers),
        ...(hasBody && { body: Buffer.concat(this.#body) }),
        // The app decides: what lies there may be none of its business, and this program must not look for it.
        redirect: 'manual',
        signal: this.#abort.signal,
        // A model may think for longer than Bun would wait.
        ...{ timeout: false },
      };
    } catch {
      this.#release();
      return fail(this.#mux, this.#stream, 'bad_request');
    }
    try {
      const answer = await fetch(url, request);
      this.#release();
      const head = writeJson({
        status: answer.status,
        headers: answerHeaders(answer.headers, url, this.#service.address),
      });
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
    } catch {
      this.#release();
      if (!this.#abort.signal.aborted) fail(this.#mux, this.#stream, 'service_unreachable');
    }
  }
}

export const readOpen = (payload: Uint8Array): Open => readJson(Open, payload);
