// SPDX-License-Identifier: AGPL-3.0-only
import type { Handshake, Noise } from 'hestia-noise';
import {
  Frame,
  type FrameType,
  framePayloadBytes,
  fromBase64Url,
  linkLimits,
  linkPrologue,
  Mux,
  readJson,
  SocketOpen,
  type StreamHandler,
  toBase64Url,
  writeJson,
} from 'hestia-protocol';
import { type Budget, fail, Request, readOpen } from './http.ts';
import type { ServiceEntry } from './services.ts';
import { Socket } from './socket.ts';
import type { Content, LinkEntry } from './store.ts';

const helloMs = 10_000;

interface Access {
  link: LinkEntry;
  services: ServiceEntry[];
}

function accessOf({ links, services }: Readonly<Content>, id: string): Access | undefined {
  const link = links.find((entry) => entry.id === id);
  return link && { link, services: services.filter((entry) => link.services.includes(entry.id)) };
}

export interface ConnectionOptions {
  noise: Noise;
  homeId: Uint8Array;
  content: () => Readonly<Content>;
  budget: Budget;
  send: (message: Uint8Array) => void;
  /** Once, when it is over for whatever reason. */
  onEnd: () => void;
}

/**
 * One app's line, from its first message on: whose link it is, the handshake, then streams. Nothing is done for it
 * before it has shown that it knows the key, and showed so freshly: the first message of the handshake alone could be
 * a recording.
 */
export class Connection {
  readonly #options: ConnectionOptions;
  readonly #hello: ReturnType<typeof setTimeout>;
  #access: Access | undefined;
  #mux: Mux | undefined;
  #ended = false;

  constructor(options: ConnectionOptions) {
    this.#options = options;
    this.#hello = setTimeout(() => this.end(), helloMs);
  }

  /** Which link it came in with, once that is proven. */
  get link(): LinkEntry | undefined {
    return this.#mux && this.#access?.link;
  }

  receive(message: Uint8Array) {
    if (this.#ended) return;
    if (this.#mux) return this.#mux.receive(message);
    try {
      this.#shakeHands(message);
    } catch {
      // The same for a link that does not exist and for a wrong key.
      this.end();
    }
  }

  /** After a change in the settings: whoever lost something, or has it at another address now, starts anew. */
  review(): void {
    if (!this.#access) return;
    const now = accessOf(this.#options.content(), this.#access.link.id);
    if (JSON.stringify(now) !== JSON.stringify(this.#access)) this.end();
  }

  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    clearTimeout(this.#hello);
    this.#mux?.end();
    this.#options.onEnd();
  }

  #shakeHands(message: Uint8Array): void {
    const { noise, homeId, content, send } = this.#options;
    const linkId = message.slice(0, 16);
    const access = accessOf(content(), toBase64Url(linkId));
    const key = access && fromBase64Url(access.link.key);
    if (!key) throw new Error('No such link');
    let handshake: Handshake | undefined;
    try {
      handshake = noise.responder(key, linkPrologue(homeId, linkId));
      handshake.read(message.slice(16));
      send(handshake.write());
      const channel = handshake.finish();
      handshake = undefined;
      this.#access = access;
      this.#mux = new Mux({
        channel,
        send,
        onStranger: (type, stream, payload) => this.#opens(type, stream, payload),
        onEnd: () => this.end(),
      });
    } finally {
      handshake?.free();
    }
  }

  #opens(type: FrameType, stream: number, payload: Uint8Array) {
    // It could be read, so the app has the key and is there now.
    clearTimeout(this.#hello);
    const mux = this.#mux;
    if (!mux || !this.#access) return;
    if (type === Frame.SERVICES) {
      const list = this.#access.services.map(({ id, name, classes }) => ({ id, name, classes }));
      const answer = writeJson({ services: list });
      if (answer.length <= framePayloadBytes) mux.post(Frame.SERVICES, stream, answer);
      else fail(mux, stream, 'too_large');
      return;
    }
    // Anything else belongs to a stream that is over here, while the app does not know it yet.
    if (type !== Frame.OPEN && type !== Frame.WS_OPEN) return;
    if (stream === 0) throw new Error('Not a stream');
    if (mux.size >= linkLimits.streams) return fail(mux, stream, 'too_many');
    let handler: StreamHandler | undefined;
    if (type === Frame.OPEN) {
      const open = readOpen(payload);
      const service = this.#find(open.service);
      handler = service && new Request(mux, stream, service, open, this.#options.budget);
    } else {
      const open = readJson(SocketOpen, payload);
      const service = this.#find(open.service);
      handler = service && new Socket(mux, stream, service, open);
    }
    if (handler) mux.add(stream, handler);
    else fail(mux, stream, 'not_linked');
  }

  #find(id: string): ServiceEntry | undefined {
    return this.#access?.services.find((service) => service.id === id);
  }
}
