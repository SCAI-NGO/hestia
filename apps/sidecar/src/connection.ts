// SPDX-License-Identifier: AGPL-3.0-only

import { type Forwarder, parseOrigin, parseTarget } from 'hestia-net';
import type { Handshake, Noise } from 'hestia-noise';
import {
  anyTarget,
  Frame,
  type FrameType,
  framePayloadBytes,
  fromBase64Url,
  linkLimits,
  linkPrologue,
  Mux,
  Open,
  proxyLimits,
  readJson,
  SocketOpen,
  type StreamHandler,
  type TargetAnswer,
  TargetOpen,
  TargetRequest,
  toBase64Url,
  writeJson,
} from 'hestia-protocol';
import { type Budget, fail, Request, toService, toTarget } from './http.ts';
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

const mayReach = ({ targets }: LinkEntry, origin: string) =>
  targets.some((one) => one.approved && (one.origin === origin || one.origin === anyTarget));

export interface ConnectionOptions {
  noise: Noise;
  homeId: Uint8Array;
  content: () => Readonly<Content>;
  budget: Budget;
  /** Makes the calls to the internet. */
  forwarder: Pick<Forwarder, 'forward'>;
  /** An app asks for one more address; the owner of these pages decides. */
  onAsk: (link: string, origin: string) => void;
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
    const before = this.#access;
    const now = accessOf(this.#options.content(), before.link.id);
    const apartFromTargets = (access?: Access) =>
      JSON.stringify(access && { ...access, link: { ...access.link, targets: [] } });
    const lost = before.link.targets.some(
      ({ origin, approved }) => approved && !(now && mayReach(now.link, origin)),
    );
    // One more address is no reason to cut the line.
    if (lost || apartFromTargets(now) !== apartFromTargets(before)) this.end();
    else this.#access = now;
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
    if (type === Frame.TARGET_ASK) return this.#asked(mux, stream, payload);
    // Anything else belongs to a stream that is over here, while the app does not know it yet.
    if (type !== Frame.OPEN && type !== Frame.WS_OPEN && type !== Frame.TARGET_OPEN) return;
    if (stream === 0) throw new Error('Not a stream');
    if (mux.size >= linkLimits.streams) return fail(mux, stream, 'too_many');
    let handler: StreamHandler | undefined;
    if (type === Frame.OPEN) {
      const open = readJson(Open, payload);
      const service = this.#find(open.service);
      const send = service && toService(service, open);
      handler = send && new Request(mux, stream, open.method, send, this.#options.budget);
    } else if (type === Frame.TARGET_OPEN) {
      const open = readJson(TargetOpen, payload);
      const target = parseTarget(open.url);
      if (!target) return fail(mux, stream, 'bad_request');
      if (!mayReach(this.#access.link, target.origin)) {
        return fail(mux, stream, 'target_not_approved');
      }
      const send = toTarget(this.#options.forwarder, target.url, open);
      handler = new Request(mux, stream, open.method, send, this.#options.budget);
    } else {
      const open = readJson(SocketOpen, payload);
      const service = this.#find(open.service);
      handler = service && new Socket(mux, stream, service, open, this.#options.budget);
    }
    if (handler) mux.add(stream, handler);
    else fail(mux, stream, 'not_linked');
  }

  #asked(mux: Mux, stream: number, payload: Uint8Array): void {
    if (!this.#access) return;
    const { link } = this.#access;
    const origin = parseOrigin(readJson(TargetRequest, payload).origin);
    const approved = origin !== null && mayReach(link, origin);
    const isNew = !approved && !link.targets.some((target) => target.origin === origin);
    const waiting = link.targets.filter((target) => !target.approved).length;
    if (!origin) fail(mux, stream, 'bad_request');
    else if (isNew && waiting >= proxyLimits.waiting) fail(mux, stream, 'too_many_waiting');
    else {
      if (isNew) this.#options.onAsk(link.id, origin);
      const answer: TargetAnswer = { status: approved ? 'approved' : 'waiting' };
      mux.post(Frame.TARGET_ASK, stream, writeJson(answer));
    }
  }

  #find(id: string): ServiceEntry | undefined {
    return this.#access?.services.find((service) => service.id === id);
  }
}
