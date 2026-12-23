// SPDX-License-Identifier: AGPL-3.0-only
import type { FeedState } from 'hestia-protocol';

/** So that one person's forgotten tabs cannot pile up. */
export const streamsPerPerson = 16;

export interface Audience {
  readonly orgId: string;
  readonly spaceId: string;
  readonly domain: string;
}

interface Stream {
  readonly userId: string;
  /** Asked before every word, so that a token or an access that has ended is told nothing more. */
  readonly allowed: () => boolean;
  readonly controller: ReadableStreamDefaultController<Uint8Array>;
  /** The latest state, if it did not go out yet because the other side reads slowly. */
  waiting: FeedState | undefined;
}

const encoder = new TextEncoder();
const event = (state: FeedState) => encoder.encode(`data: ${JSON.stringify(state)}\n\n`);
const stillHere = encoder.encode(':\n\n');
/** Pieces a slow reader may leave lying before only the latest state is kept. */
const queued = 8;

/** Who is listening for changes, kept in memory: whoever comes back is told the state anew. */
export class Signals {
  readonly #streams = new Map<string, Set<Stream>>();

  /** A stream of server-sent events that begins with `state`. */
  open(
    audience: Audience & { readonly userId: string },
    state: FeedState,
    allowed: () => boolean,
  ): ReadableStream<Uint8Array> {
    const key = keyOf(audience);
    const { userId } = audience;
    let stream: Stream;
    return new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          stream = { userId, allowed, controller, waiting: undefined };
          const all = this.#streams.get(key) ?? new Set();
          this.#streams.set(key, all.add(stream));
          const own = [...all].filter((other) => other.userId === userId);
          if (own.length > streamsPerPerson && own[0]) this.#end(key, own[0]);
          controller.enqueue(event(state));
        },
        pull: (controller) => {
          if (!stream.waiting) return;
          controller.enqueue(event(stream.waiting));
          stream.waiting = undefined;
        },
        cancel: () => this.#forget(key, stream),
      },
      { highWaterMark: queued },
    );
  }

  /** After the commit, never inside it. */
  publish(audience: Audience, state: FeedState): void {
    const key = keyOf(audience);
    for (const stream of this.#streams.get(key) ?? []) {
      if (!this.#mayHear(key, stream)) continue;
      if ((stream.controller.desiredSize ?? 0) > 0) stream.controller.enqueue(event(state));
      else stream.waiting = state;
    }
  }

  /** To be called every 25 seconds: proxies and clients drop a line on which nothing moves. */
  tick(): void {
    for (const [key, streams] of this.#streams) {
      for (const stream of streams) {
        if (!this.#mayHear(key, stream)) continue;
        if ((stream.controller.desiredSize ?? 0) > 0) stream.controller.enqueue(stillHere);
      }
    }
  }

  close(): void {
    for (const [key, streams] of this.#streams) {
      for (const stream of streams) this.#end(key, stream);
    }
  }

  get size(): number {
    return [...this.#streams.values()].reduce((sum, streams) => sum + streams.size, 0);
  }

  #mayHear(key: string, stream: Stream): boolean {
    if (stream.allowed()) return true;
    this.#end(key, stream);
    return false;
  }

  #end(key: string, stream: Stream): void {
    this.#forget(key, stream);
    stream.controller.close();
  }

  #forget(key: string, stream: Stream): void {
    const streams = this.#streams.get(key);
    streams?.delete(stream);
    if (streams?.size === 0) this.#streams.delete(key);
  }
}

// As JSON, since an app chooses its domain and no separator is safe from that.
const keyOf = ({ orgId, spaceId, domain }: Audience) => JSON.stringify([orgId, spaceId, domain]);
