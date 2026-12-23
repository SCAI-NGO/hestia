// SPDX-License-Identifier: Apache-2.0
import type { Handshake } from 'hestia-noise';
import {
  type LinkSecret,
  linkPrologue,
  Mux,
  RelayClose,
  relayReady,
  type StreamHandler,
} from 'hestia-protocol';
import { HestiaError } from '../http.ts';
import type { Tokens } from '../oauth.ts';

/** In milliseconds. An object, so that a test need not wait for an hour. */
export const linkTimes = {
  opening: 20_000,
  /** The relay gives a sign of life every 25 seconds. */
  silence: 60_000,
  idle: 2 * 60_000,
  /** Then a new one takes over, with fresh keys. */
  age: 60 * 60_000,
  /** How long before the end of a token the relay gets the next. */
  renewal: 30_000,
};

export const offline = () =>
  new HestiaError(
    'home_offline',
    'Your computer at home is not connected. Is it on, and is the program running?',
  );
export const notLinked = () =>
  new HestiaError('not_linked', 'At home, this app is not linked any more. Link it again.');
const lost = () => new HestiaError('unreachable', 'The connection to your home broke off.');

export interface Opening {
  /** The relay's address, `wss://…`. */
  url: string;
  /** The home, as the server calls it. */
  home: string;
  secret: LinkSecret;
  access: () => Promise<Tokens>;
  renew: (stale: Tokens) => Promise<Tokens>;
  onEnd: () => void;
}

/** One encrypted line to the program at home. The server passes it on and can read nothing. */
export class LinkConnection {
  readonly #socket: WebSocket;
  readonly #access: () => Promise<Tokens>;
  readonly #onEnd: () => void;
  readonly mux: Mux;
  readonly #openedAt = Date.now();
  #heardAt = Date.now();
  #streams = 0;
  #silence: ReturnType<typeof setTimeout> | undefined;
  #idle: ReturnType<typeof setTimeout> | undefined;
  #renewal: ReturnType<typeof setTimeout> | undefined;

  /** Once hands are shaken. */
  constructor(socket: WebSocket, handshake: Handshake, tokens: Tokens, { access, onEnd }: Opening) {
    this.#socket = socket;
    this.#access = access;
    this.#onEnd = onEnd;
    this.mux = new Mux({
      channel: handshake.finish(),
      send: (sealed) => {
        // Between the other side's goodbye and `onclose` a browser would only complain.
        if (this.#open) socket.send(new Uint8Array(sealed));
      },
      onEnd: () => this.#ended(),
    });
    socket.onmessage = ({ data }) => {
      this.#heard();
      if (typeof data !== 'string') this.mux.receive(new Uint8Array(data as ArrayBuffer));
    };
    socket.onclose = () => this.end();
    this.#heard();
    this.#rest();
    this.#renewAfter(tokens);
  }

  /** Throws a HestiaError that says why it did not work. */
  static async open(opening: Opening): Promise<LinkConnection> {
    const { loadNoise } = await import('hestia-noise');
    const noise = await loadNoise();
    const tokens = await opening.access();
    try {
      return await attempt(opening, noise, tokens);
    } catch (error) {
      // Ended early, or this device's clock is behind. Once only, as for every other request.
      if (!(error instanceof HestiaError) || error.code !== 'signed_out') throw error;
      return attempt(opening, noise, await opening.renew(tokens));
    }
  }

  /** Whether something new may start on it. After a sleep the line is dead, and nobody has said so yet. */
  get usable(): boolean {
    const now = Date.now();
    return (
      !this.mux.ended &&
      this.#open &&
      now - this.#heardAt < linkTimes.silence &&
      now - this.#openedAt < linkTimes.age
    );
  }

  get #open(): boolean {
    return this.#socket.readyState === WebSocket.OPEN;
  }

  /** Gives the stream its number. */
  add(handler: StreamHandler): number {
    clearTimeout(this.#idle);
    const stream = ++this.#streams;
    this.mux.add(stream, handler);
    return stream;
  }

  drop(stream: number): void {
    this.mux.drop(stream);
    if (this.mux.size === 0) this.#rest();
  }

  end(): void {
    this.mux.end();
  }

  /** Ends it as soon as nothing runs, since another one has taken over. */
  retire(): void {
    if (this.mux.size === 0) this.end();
  }

  #rest() {
    clearTimeout(this.#idle);
    if (!this.usable) return this.end();
    this.#idle = setTimeout(() => this.retire(), linkTimes.idle);
  }

  #heard(): void {
    this.#heardAt = Date.now();
    clearTimeout(this.#silence);
    this.#silence = setTimeout(() => this.end(), linkTimes.silence);
  }

  /** The relay lets nobody stay whose token has ended. */
  #renewAfter({ expiresAt }: Tokens): void {
    const wait = Math.max(1000, expiresAt - linkTimes.renewal - Date.now());
    this.#renewal = setTimeout(async () => {
      try {
        const tokens = await this.#access();
        if (this.mux.ended || !this.#open) return;
        this.#socket.send(JSON.stringify({ token: tokens.accessToken }));
        this.#renewAfter(tokens);
      } catch {
        // Then the relay ends it when the time has come.
      }
    }, wait);
  }

  #ended(): void {
    clearTimeout(this.#silence);
    clearTimeout(this.#idle);
    clearTimeout(this.#renewal);
    this.#socket.close();
    this.#onEnd();
  }
}

function attempt(
  opening: Opening,
  noise: Awaited<ReturnType<typeof import('hestia-noise').loadNoise>>,
  tokens: Tokens,
): Promise<LinkConnection> {
  const { url, home, secret } = opening;
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    let handshake: Handshake | undefined;
    const fail = (error: HestiaError) => {
      clearTimeout(limit);
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
      handshake?.free();
      handshake = undefined;
      reject(error);
    };
    const limit = setTimeout(() => fail(lost()), linkTimes.opening);
    socket.onopen = () => socket.send(JSON.stringify({ token: tokens.accessToken, home }));
    socket.onclose = ({ code }) => fail(reasonOf(code, handshake !== undefined));
    socket.onmessage = ({ data }) => {
      if (data === relayReady) {
        handshake = noise.initiator(secret.key, linkPrologue(secret.homeId, secret.linkId));
        socket.send(Uint8Array.of(...secret.linkId, ...handshake.write()));
      } else if (typeof data !== 'string' && handshake) {
        try {
          handshake.read(new Uint8Array(data as ArrayBuffer));
        } catch {
          return fail(notLinked());
        }
        clearTimeout(limit);
        resolve(new LinkConnection(socket, handshake, tokens, opening));
      }
    };
  });
}

/** `asked`: the relay has let us through, so it is the program at home that hung up. */
function reasonOf(code: number, asked: boolean): HestiaError {
  if (code === RelayClose.refused) {
    return new HestiaError('signed_out', 'You are not connected. Connect again.');
  }
  if (code === RelayClose.offline) return offline();
  if (code === RelayClose.notYours) return notLinked();
  if (code === RelayClose.tooMany) {
    return new HestiaError('unreachable', 'Too many devices are connected to your home.');
  }
  return asked && code === 1000 ? notLinked() : lost();
}
