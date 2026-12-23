// SPDX-License-Identifier: Apache-2.0
import { HestiaError } from './http.ts';
import type { OAuth, Tokens } from './oauth.ts';

/** The server says something every 25 seconds. A line that is silent for longer than this is dead. */
const silenceMs = 60_000;
/** After this much silence, a page that comes back does not wait for the rest of the minute. */
const doubtMs = 30_000;
const firstWaitMs = 1000;
const longestWaitMs = 5 * 60_000;

export type OnChange = (listener: () => void) => () => void;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Makes `onChange`. It uses `fetch`, since `EventSource` cannot send a token. */
export function onChangeOf(oauth: OAuth, fetchWith: Fetch): OnChange {
  return (listener) => {
    const line = new Line(oauth, fetchWith, listener);
    return () => line.stop();
  };
}

class Line {
  readonly #oauth: OAuth;
  readonly #fetch: Fetch;
  readonly #listener: () => void;
  #stopped = false;
  #connection: AbortController | undefined;
  #heardAt = 0;
  #waitMs = firstWaitMs;
  /** Ends the pause between two attempts. */
  #wake: (() => void) | undefined;

  constructor(oauth: OAuth, fetchWith: Fetch, listener: () => void) {
    this.#oauth = oauth;
    this.#fetch = fetchWith;
    this.#listener = listener;
    // Neither exists in a worker, where the line itself has to do.
    globalThis.document?.addEventListener('visibilitychange', this.#shown);
    globalThis.addEventListener?.('online', this.#online);
    void this.#run();
  }

  stop(): void {
    this.#stopped = true;
    globalThis.document?.removeEventListener('visibilitychange', this.#shown);
    globalThis.removeEventListener?.('online', this.#online);
    this.#connection?.abort();
    this.#wake?.();
  }

  readonly #shown = () => {
    if (document.visibilityState !== 'visible') return;
    this.#call();
    if (Date.now() - this.#heardAt > doubtMs) this.#anew();
  };
  readonly #online = () => {
    this.#call();
    this.#anew();
  };

  /** Drops the line, if there is one, and connects at once. */
  #anew(): void {
    this.#waitMs = firstWaitMs;
    if (this.#wake) this.#wake();
    else {
      this.#waitMs = 0;
      this.#connection?.abort();
    }
  }

  #call(): void {
    if (this.#stopped) return;
    try {
      this.#listener();
    } catch (error) {
      // The app's own mistake: it shows up as one, but does not end the line.
      reportError(error);
    }
  }

  async #run(): Promise<void> {
    while (!this.#stopped) {
      const startedAt = Date.now();
      try {
        await this.#listen();
      } catch (error) {
        if (error instanceof HestiaError && error.code === 'signed_out') {
          // An app that only listens would never learn of it.
          this.#call();
          // Whoever connects again calls onChange again, too.
          return this.stop();
        }
      }
      if (this.#stopped) return;
      // Usually the token has ended, after ten minutes. A server that hangs up at once is left alone for longer.
      if (Date.now() - startedAt > silenceMs) this.#waitMs = Math.min(this.#waitMs, firstWaitMs);
      // Spread out, or all devices would come back at the same moment after the server was away.
      const waitMs = this.#waitMs * (1 + Math.random() / 10);
      this.#waitMs = Math.min(Math.max(this.#waitMs * 2, firstWaitMs), longestWaitMs);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, waitMs);
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.#wake = undefined;
    }
  }

  /** Until the line ends, in whatever way. */
  async #listen(): Promise<void> {
    const connection = new AbortController();
    this.#connection = connection;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      this.#heardAt = Date.now();
      clearTimeout(silence);
      silence = setTimeout(() => connection.abort(), silenceMs);
    };
    heard();
    try {
      const { api } = await this.#oauth.server();
      const open = ({ accessToken }: Tokens) =>
        this.#fetch(`${api}/events`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: 'manual',
          // Firefox lets one request at a time fill a cache entry, even if the answer is not to be stored. A second tab
          // would hear nothing until the line of the first has ended.
          cache: 'no-store',
          signal: connection.signal,
        });
      const tokens = await this.#oauth.access();
      connection.signal.throwIfAborted();
      let answer = await open(tokens);
      if (answer.status === 401) {
        const fresh = await this.#oauth.renew(tokens);
        connection.signal.throwIfAborted();
        answer = await open(fresh);
      }
      if (answer.status !== 200 || !answer.body) return;
      await this.#read(answer.body, connection.signal, heard);
    } finally {
      clearTimeout(silence);
      // Also for an answer nobody has read.
      connection.abort();
    }
  }

  async #read(body: ReadableStream<Uint8Array>, ended: AbortSignal, heard: () => void) {
    const reader = body.getReader();
    const cancel = () => void reader.cancel().catch(() => {});
    ended.addEventListener('abort', cancel);
    const decoder = new TextDecoder();
    let rest = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done || ended.aborted) return;
      heard();
      const events = (rest + decoder.decode(value, { stream: true })).split('\n\n');
      rest = events.pop() ?? '';
      // A server that never ends an event must not fill the memory.
      if (rest.length > 10_000) return;
      // Several at once are one reason to look.
      if (events.some((event) => event.startsWith('data:'))) this.#call();
    }
  }
}
