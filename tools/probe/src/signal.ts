// SPDX-License-Identifier: AGPL-3.0-only
import { FeedState } from 'hestia-protocol';
import * as v from 'valibot';
import type { App } from './app.ts';
import type { Connection } from './connection.ts';

type Reader = Pick<ReadableStreamDefaultReader<Uint8Array>, 'read'>;

/** An open line on which the server says that something has changed. */
export class Signal {
  readonly #reader: Reader;
  readonly #abort: AbortController;
  readonly #decoder = new TextDecoder();
  #rest = '';

  private constructor(reader: Reader, abort: AbortController) {
    this.#reader = reader;
    this.#abort = abort;
  }

  /** Opens the line and hears where the feed stands. */
  static async open(connection: Connection, app: App): Promise<Signal> {
    const abort = new AbortController();
    const answer = await fetch(`${connection.origin}/api/v1/events`, {
      headers: await app.headers(),
      signal: abort.signal,
    });
    if (answer.status !== 200 || !answer.body) {
      throw new Error(`/api/v1/events answered ${answer.status}`);
    }
    const signal = new Signal(answer.body.getReader(), abort);
    await signal.until(0);
    return signal;
  }

  /** Waits until the feed has reached `seq`. */
  async until(seq: number, withinMs = 5000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`the live signal did not come within ${withinMs / 1000} seconds`)),
        withinMs,
      );
    });
    try {
      while ((await Promise.race([this.#next(), late])) < seq);
    } finally {
      clearTimeout(timer);
    }
  }

  async #next(): Promise<number> {
    while (true) {
      const end = this.#rest.indexOf('\n\n');
      if (end >= 0) {
        const event = this.#rest.slice(0, end);
        this.#rest = this.#rest.slice(end + 2);
        if (!event.startsWith('data:')) continue;
        return v.parse(FeedState, JSON.parse(event.slice(5))).seq;
      }
      const { value, done } = await this.#reader.read();
      if (done) throw new Error('the server ended the live signal');
      this.#rest += this.#decoder.decode(value, { stream: true });
    }
  }

  close(): void {
    this.#abort.abort();
  }
}
