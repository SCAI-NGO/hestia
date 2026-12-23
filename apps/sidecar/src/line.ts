// SPDX-License-Identifier: AGPL-3.0-only
import { Forwarder } from 'hestia-net';
import type { Noise } from 'hestia-noise';
import {
  EnrolResponse,
  fromBase64Url,
  linkLimits,
  packRelay,
  Relay,
  RelayClose,
  readEnrolmentCode,
  relayReady,
  unpackRelay,
} from 'hestia-protocol';
import * as v from 'valibot';
import { isAroundHere, lookUpFromHere } from './around.ts';
import { Connection } from './connection.ts';
import { Budget } from './http.ts';
import { askForTarget } from './links.ts';
import type { Home, Store } from './store.ts';
import type { LineState } from './wire.ts';

export interface Usage {
  /** In milliseconds. */
  last: number;
  bytes: number;
  connections: number;
}

const usual = { firstPause: 1000, longestPause: 60_000, silence: 60_000 };

/**
 * The one line to Hestia, which this program opens, so that no port at home has to be. Everything apps say comes
 * through it. It comes back by itself.
 */
export class Line {
  readonly #store: Store;
  readonly #noise: Noise;
  readonly #times: typeof usual;
  readonly #forwarder: Pick<Forwarder, 'forward'>;
  readonly #budget = new Budget();
  readonly #connections = new Map<number, Connection>();
  /** In memory only, by link. */
  readonly #usage = new Map<string, Omit<Usage, 'connections'>>();
  readonly #stopListening: () => void;
  #socket: WebSocket | undefined;
  /** The home the socket belongs to. */
  #home: Home | null = null;
  #state: LineState = 'none';
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** The last two are for tests. */
  constructor(
    store: Store,
    noise: Noise,
    times: Partial<typeof usual> = {},
    forwarder: Pick<Forwarder, 'forward'> = new Forwarder({
      isBlocked: (ip) => isAroundHere(ip),
      lookup: (name) => lookUpFromHere(name),
    }),
  ) {
    this.#forwarder = forwarder;
    this.#store = store;
    this.#noise = noise;
    this.#times = { ...usual, ...times };
    this.#stopListening = store.onChange(() => this.#review());
    this.#review();
  }

  get state(): LineState {
    return this.#state;
  }

  usageOf(link: string): Usage | undefined {
    const usage = this.#usage.get(link);
    const connections = [...this.#connections.values()].filter((c) => c.link?.id === link).length;
    return usage && { ...usage, connections };
  }

  stop(): void {
    this.#stopListening();
    this.#hangUp('none');
  }

  #review(): void {
    if (this.#store.locked) {
      this.#state = 'locked';
      return;
    }
    const { home, links } = this.#store.content;
    if (home?.credential !== this.#home?.credential) {
      this.#home = home;
      this.#failures = 0;
      this.#hangUp('none');
      if (home) this.#dial(home);
      return;
    }
    if (!home) this.#state = 'none';
    for (const connection of [...this.#connections.values()]) connection.review();
    for (const id of this.#usage.keys()) {
      if (!links.some((link) => link.id === id)) this.#usage.delete(id);
    }
  }

  #dial(home: Home): void {
    this.#state = 'offline';
    const url = `${home.server.replace(/^http/, 'ws')}/link/connect`;
    const socket = new WebSocket(url, { perMessageDeflate: false } as never);
    this.#socket = socket;
    socket.binaryType = 'arraybuffer';
    // A dead line says nothing, not even that it is dead.
    const alive = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.#lost(socket), this.#times.silence);
    };
    alive();
    socket.onopen = () => socket.send(JSON.stringify({ credential: home.credential }));
    socket.onmessage = ({ data }) => {
      if (this.#socket !== socket) return;
      alive();
      if (data === relayReady) {
        this.#state = 'online';
        this.#failures = 0;
      } else if (typeof data !== 'string') {
        try {
          this.#heard(socket, new Uint8Array(data));
        } catch {
          // Whatever a server says must not end this program.
          this.#lost(socket);
        }
      }
    };
    socket.onclose = ({ code }) => {
      if (this.#socket !== socket) return;
      if (code === RelayClose.refused) this.#hangUp('refused');
      else if (code === RelayClose.replaced) this.#hangUp('replaced');
      else this.#lost(socket);
    };
  }

  #lost(socket: WebSocket): void {
    if (this.#socket !== socket) return;
    this.#hangUp('offline');
    const { firstPause, longestPause } = this.#times;
    const pause = Math.min(longestPause, firstPause * 2 ** this.#failures++);
    // Scattered, or every home would come back in the same second after a restart of Hestia.
    this.#timer = setTimeout(
      () => this.#home && this.#dial(this.#home),
      pause * (0.5 + Math.random() / 2),
    );
  }

  #hangUp(state: LineState): void {
    clearTimeout(this.#timer);
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
    this.#state = state;
    for (const connection of [...this.#connections.values()]) connection.end();
    this.#connections.clear();
  }

  #heard(socket: WebSocket, message: Uint8Array): void {
    const { kind, connection: number, content } = unpackRelay(message);
    if (kind === Relay.OPENED) this.#welcome(socket, number);
    const connection = this.#connections.get(number);
    if (kind === Relay.CLOSED) connection?.end();
    if (kind !== Relay.DATA || !connection) return;
    connection.receive(content);
    this.#count(connection, content.length);
  }

  #welcome(socket: WebSocket, number: number): void {
    const homeId = fromBase64Url(this.#home?.id ?? '');
    if (!homeId || this.#connections.has(number)) return;
    const say = (kind: number, content?: Uint8Array) => {
      if (this.#socket !== socket) return;
      socket.send(new Uint8Array(packRelay(kind, number, content)));
    };
    // The relay keeps to it by itself, but nobody has to trust it for that.
    if (this.#connections.size >= linkLimits.apps) {
      say(Relay.CLOSED);
      return;
    }
    const connection: Connection = new Connection({
      noise: this.#noise,
      homeId,
      content: () => this.#store.content,
      budget: this.#budget,
      forwarder: this.#forwarder,
      onAsk: (link, origin) => askForTarget(this.#store, link, origin),
      send: (sealed) => {
        say(Relay.DATA, sealed);
        this.#count(connection, sealed.length);
      },
      onEnd: () => {
        this.#connections.delete(number);
        say(Relay.CLOSED);
      },
    });
    this.#connections.set(number, connection);
  }

  #count(connection: Connection, bytes: number): void {
    const id = connection?.link?.id;
    if (!id) return;
    this.#usage.set(id, { last: Date.now(), bytes: (this.#usage.get(id)?.bytes ?? 0) + bytes });
  }
}

export class EnrolError extends Error {
  override readonly name = 'EnrolError';
  /** For the pages, which say it in the person's language. */
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Trades the code from Hestia's page for this program's own credential. The message of an EnrolError is for people. */
export async function enrol(code: string): Promise<Home> {
  const read = readEnrolmentCode(code);
  if (!read) {
    throw new EnrolError(
      'code_malformed',
      'This is not a code for a home link. Add one in your account in Hestia and copy the whole code.',
    );
  }
  const url = URL.canParse(read.server) ? new URL(read.server) : null;
  const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
  // The credential goes there: not readable for everybody on the way.
  if (!url || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new EnrolError(
      'code_plain_http',
      'The code names an address without https. Only this computer may do without.',
    );
  }
  let response: Response;
  try {
    response = await fetch(`${url.origin}/link/enrol`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: read.secret }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new EnrolError('code_unreachable', `${url.host} cannot be reached from here.`);
  }
  if (response.status === 410) {
    throw new EnrolError(
      'code_gone',
      'This code was used already or is too old. Make a new one in Hestia.',
    );
  }
  if (response.status === 429)
    throw new EnrolError('too_many', 'Too many attempts. Wait a minute.');
  const answer = v.safeParse(EnrolResponse, await response.json().catch(() => null));
  if (!response.ok || !answer.success) {
    throw new EnrolError(
      'code_elsewhere',
      `${url.host} answered, but not as a Hestia with home links does.`,
    );
  }
  return { server: url.origin, ...answer.output };
}
