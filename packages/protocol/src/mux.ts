// SPDX-License-Identifier: Apache-2.0
import {
  Frame,
  type FrameType,
  framePayloadBytes,
  linkLimits,
  pack,
  paddedLength,
  unpack,
} from './link.ts';

/** What the encryption offers, as hestia-noise does. */
export interface SealedChannel {
  seal(plain: Uint8Array): Uint8Array;
  open(sealed: Uint8Array): Uint8Array;
  free(): void;
}

export interface StreamHandler {
  /** `payload` is only valid during the call. */
  frame(type: FrameType, payload: Uint8Array): void;
  /** The connection is gone. */
  lost(): void;
}

interface Stream {
  handler: StreamHandler;
  /** What may still be sent. */
  credit: number;
  /** What has come and was not taken yet. */
  waiting: number;
  /** What was taken and not reported yet. */
  taken: number;
}

/** Credit goes back in portions, or there would be a message for every message. */
const reportAt = linkLimits.streamCredit / 4;

/**
 * Many streams over one sealed connection, the same on both sides. A WebSocket has no brake, so each side sends only
 * what the other has given credit for: per stream, given back when the reader takes the data, so that a slow reader
 * holds up its own service only; and for the connection, given back on arrival, so that nothing piles up in the relay.
 */
export class Mux {
  readonly #channel: SealedChannel;
  readonly #send: (sealed: Uint8Array) => void;
  readonly #onStranger: (type: FrameType, stream: number, payload: Uint8Array) => void;
  readonly #onEnd: () => void;
  readonly #streams = new Map<number, Stream>();
  readonly #waiters = new Set<() => void>();
  #credit: number = linkLimits.connectionCredit;
  #arrived = 0;
  #ended = false;

  constructor(options: {
    channel: SealedChannel;
    send: (sealed: Uint8Array) => void;
    /** A frame for a stream nobody has added. It may be a late one, for a stream that is over. */
    onStranger?: (type: FrameType, stream: number, payload: Uint8Array) => void;
    /** Once, whoever ended it. */
    onEnd: () => void;
  }) {
    this.#channel = options.channel;
    this.#send = options.send;
    this.#onStranger = options.onStranger ?? (() => {});
    this.#onEnd = options.onEnd;
  }

  get size(): number {
    return this.#streams.size;
  }

  get ended(): boolean {
    return this.#ended;
  }

  add(stream: number, handler: StreamHandler): void {
    this.#streams.set(stream, {
      handler,
      credit: linkLimits.streamCredit,
      waiting: 0,
      taken: 0,
    });
  }

  /** Afterwards its handler hears nothing more, and data still to be sent is given up. */
  drop(stream: number): void {
    this.#streams.delete(stream);
    this.#wake();
  }

  /** For everything but content. */
  post(type: FrameType, stream: number, payload: Uint8Array = new Uint8Array()): void {
    if (!this.#ended) this.#send(this.#channel.seal(pack(type, stream, payload)));
  }

  /**
   * Sends content, in as many frames as it takes, as fast as the reader goes. `prefix` says what each frame starts with.
   * False if the stream ended before everything was sent.
   */
  async data(
    type: FrameType,
    stream: number,
    content: Uint8Array,
    prefix?: (last: boolean) => number,
  ): Promise<boolean> {
    const room = framePayloadBytes - (prefix ? 1 : 0);
    let from = 0;
    do {
      const piece = content.subarray(from, from + room);
      from += room;
      let payload: Uint8Array = piece;
      if (prefix) {
        payload = new Uint8Array(piece.length + 1);
        payload[0] = prefix(from >= content.length);
        payload.set(piece, 1);
      }
      const cost = paddedLength(payload.length);
      while (true) {
        const state = this.#streams.get(stream);
        if (this.#ended || !state) return false;
        if (state.credit >= cost && this.#credit >= cost) {
          state.credit -= cost;
          this.#credit -= cost;
          break;
        }
        await new Promise<void>((resolve) => this.#waiters.add(resolve));
      }
      this.post(type, stream, payload);
    } while (from < content.length);
    return true;
  }

  /** The reader has taken a frame's content of this length: the other side may send as much again. */
  took(stream: number, payloadBytes: number): void {
    const state = this.#streams.get(stream);
    if (!state) return;
    const cost = paddedLength(payloadBytes);
    state.waiting -= cost;
    state.taken += cost;
    if (state.taken < reportAt) return;
    this.#give(stream, state.taken);
    state.taken = 0;
  }

  /** Anything wrong with the message ends the connection. */
  receive(sealed: Uint8Array): void {
    if (this.#ended) return;
    try {
      this.#take(this.#channel.open(sealed));
    } catch {
      this.end();
    }
  }

  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    const streams = [...this.#streams.values()];
    this.#streams.clear();
    this.#wake();
    for (const { handler } of streams) handler.lost();
    this.#channel.free();
    this.#onEnd();
  }

  #take(plain: Uint8Array): void {
    const { type, stream, payload } = unpack(plain);
    if (type === Frame.CREDIT) {
      const more = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(
        0,
      );
      const state = this.#streams.get(stream);
      if (stream === 0) this.#credit += more;
      else if (state) state.credit += more;
      if (
        this.#credit > linkLimits.connectionCredit ||
        (state?.credit ?? 0) > linkLimits.streamCredit
      )
        throw new Error('More credit than there is');
      this.#wake();
      return;
    }
    const state = this.#streams.get(stream);
    if (type === Frame.DATA || type === Frame.WS_DATA) {
      this.#arrived += plain.length;
      if (this.#arrived >= reportAt) {
        this.#give(0, this.#arrived);
        this.#arrived = 0;
      }
      if (state) {
        state.waiting += plain.length;
        if (state.waiting > linkLimits.streamCredit)
          throw new Error('More than there was credit for');
      }
    }
    if (state) state.handler.frame(type, payload);
    else this.#onStranger(type, stream, payload);
  }

  #give(stream: number, bytes: number): void {
    const payload = new Uint8Array(4);
    new DataView(payload.buffer).setUint32(0, bytes);
    this.post(Frame.CREDIT, stream, payload);
  }

  #wake(): void {
    const waiters = [...this.#waiters];
    this.#waiters.clear();
    for (const resolve of waiters) resolve();
  }
}
