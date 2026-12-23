// SPDX-License-Identifier: AGPL-3.0-only
import type { Server, ServerWebSocket } from 'bun';
import {
  AppHello,
  AppToken,
  HomeHello,
  Relay as Kind,
  type LinkAccess,
  linkLimits,
  packRelay,
  RelayClose,
  relayHeaderBytes,
  relayReady,
  unpackRelay,
} from 'hestia-protocol';
import * as v from 'valibot';
import type { Core } from './core.ts';

const appsPerHome = 64;
const helloMs = 5000;
/** Sockets that have not said yet who they are. */
const strangers = 1000;
/** The largest Noise message, and what the relay puts in front. */
const messageBytes = 65_535 + 16 + relayHeaderBytes;
/** What may wait for one app. Both sides keep to `connectionCredit`; this leaves room for all that is not content. */
const appWaits = 2 * linkLimits.connectionCredit;
const homeWaits = 16 * linkLimits.connectionCredit;

interface AppSocket {
  kind: 'app';
  origin: string | null;
  /** Set once it is let in. */
  token: string;
  expiresAt: number;
  home: Home | undefined;
  connection: number;
  hello: ReturnType<typeof setTimeout> | undefined;
  asked: boolean;
}
interface HomeSocket {
  kind: 'home';
  home: Home | undefined;
  hello: ReturnType<typeof setTimeout> | undefined;
  asked: boolean;
}
type SocketData = AppSocket | HomeSocket;
type App = ServerWebSocket<SocketData>;

interface Home {
  readonly id: string;
  readonly credential: string;
  readonly socket: ServerWebSocket<SocketData>;
  readonly apps: Map<number, App>;
  next: number;
}

/**
 * Joins an app and the program at a person's home. All it sees of what they say is its length: they encrypt it with a
 * key that never comes by here.
 */
export class Relay {
  readonly #core: Core;
  readonly #now: () => number;
  readonly #homes = new Map<string, Home>();
  #strangers = 0;

  constructor(core: Core, now: () => number = Date.now) {
    this.#core = core;
    this.#now = now;
  }

  /** For `Bun.serve`. */
  readonly fetch = (request: Request, server: Server<SocketData>): Response | undefined => {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return Response.json({ status: 'ok' });
    const kind = { '/api/v1/link/connect': 'app', '/link/connect': 'home' }[pathname];
    if (!kind) return new Response(null, { status: 404 });
    if (this.#strangers >= strangers) return new Response(null, { status: 503 });
    const start = { home: undefined, hello: undefined, asked: false };
    const data: SocketData =
      kind === 'home'
        ? { kind: 'home', ...start }
        : {
            kind: 'app',
            origin: request.headers.get('Origin'),
            token: '',
            expiresAt: 0,
            connection: 0,
            ...start,
          };
    if (server.upgrade(request, { data })) return undefined;
    return new Response(null, { status: 426, headers: { Upgrade: 'websocket' } });
  };

  /** For `Bun.serve`. Bun pings by itself and closes a socket that is silent for `idleTimeout` seconds. */
  readonly websocket = {
    data: {} as SocketData,
    maxPayloadLength: messageBytes,
    idleTimeout: 60,
    backpressureLimit: homeWaits + messageBytes,
    perMessageDeflate: false,
    open: (socket: ServerWebSocket<SocketData>) => {
      this.#strangers++;
      socket.data.hello = setTimeout(() => socket.close(RelayClose.refused), helloMs);
    },
    message: (socket: ServerWebSocket<SocketData>, message: string | Buffer) => {
      if (typeof message === 'string') void this.#said(socket, message);
      else if (socket.data.kind === 'app') this.#fromApp(socket, message);
      else this.#fromHome(socket, message);
    },
    close: (socket: ServerWebSocket<SocketData>) => this.#closed(socket),
  };

  /** Every 25 seconds: lets both sides know that the line is alive, which a WebSocket in a browser cannot ask. */
  tick(): void {
    for (const { socket, apps } of this.#homes.values()) {
      socket.sendText('.');
      for (const app of apps.values()) app.sendText('.');
    }
  }

  /** Every 30 seconds: ends what is no longer allowed. If core does not answer, everything stays for now. */
  async check(): Promise<void> {
    await Promise.all(
      [...this.#homes.values()].map(async (home) => {
        const known = await this.#core.home(home.credential).catch(() => undefined);
        if (known === null) return home.socket.close(RelayClose.refused);
        await Promise.all(
          [...home.apps.values()].map(async (app) => {
            if (app.data.kind !== 'app') return;
            if (app.data.expiresAt * 1000 <= this.#now()) return app.close(RelayClose.refused);
            const access = await this.#core.app(app.data.token).catch(() => undefined);
            if (access === null) app.close(RelayClose.refused);
            else if (access && !mayReach(access, home.id)) app.close(RelayClose.notYours);
          }),
        );
      }),
    );
  }

  async #said(socket: ServerWebSocket<SocketData>, text: string): Promise<void> {
    const { data } = socket;
    // One at a time. Nobody who keeps to the protocol asks twice at once.
    if (data.asked) return socket.close(RelayClose.refused);
    data.asked = true;
    // The time is for whoever says nothing. How long core may take has a limit of its own, and is not the caller's fault:
    // told `refused`, a home would never come back.
    clearTimeout(data.hello);
    try {
      if (data.kind === 'home') await this.#homeSays(socket, data, text);
      else if (data.home) await this.#appRenews(socket, data, text);
      else await this.#appSays(socket, data, text);
    } catch {
      // Not what was agreed, or core is not there. The latter passes: 1013 means "try again later".
      socket.close(1013);
    }
    data.asked = false;
  }

  async #homeSays(socket: ServerWebSocket<SocketData>, data: HomeSocket, text: string) {
    if (data.home) return socket.close(RelayClose.refused);
    const { credential } = v.parse(HomeHello, JSON.parse(text));
    const known = await this.#core.home(credential);
    if (!known) return socket.close(RelayClose.refused);
    if (socket.readyState !== WebSocket.OPEN) return;
    // The line before it is dead, or somebody has copied the credential: the first one
    // stops then and says so, which the owner notices.
    this.#homes.get(known.id)?.socket.close(RelayClose.replaced);
    const home: Home = { id: known.id, credential, socket, apps: new Map(), next: 1 };
    this.#letIn(data);
    data.home = home;
    this.#homes.set(home.id, home);
    socket.sendText(relayReady);
  }

  async #appSays(socket: ServerWebSocket<SocketData>, data: AppSocket, text: string) {
    const { token, home: homeId } = v.parse(AppHello, JSON.parse(text));
    const access = await this.#core.app(token);
    if (!access) return socket.close(RelayClose.refused);
    // Programs that are no browsers do not name an origin. In a browser, nobody can leave it out.
    if (data.origin !== null && data.origin !== access.origin)
      return socket.close(RelayClose.refused);
    if (!mayReach(access, homeId)) return socket.close(RelayClose.notYours);
    if (socket.readyState !== WebSocket.OPEN) return;
    const home = this.#homes.get(homeId);
    if (!home) return socket.close(RelayClose.offline);
    if (home.apps.size >= appsPerHome) return socket.close(RelayClose.tooMany);
    this.#letIn(data);
    data.token = token;
    data.expiresAt = access.expiresAt;
    data.home = home;
    data.connection = home.next++;
    home.apps.set(data.connection, socket);
    home.socket.sendBinary(packRelay(Kind.OPENED, data.connection));
    socket.sendText(relayReady);
  }

  async #appRenews(socket: ServerWebSocket<SocketData>, data: AppSocket, text: string) {
    const { token } = v.parse(AppToken, JSON.parse(text));
    const access = await this.#core.app(token);
    if (!access || !data.home || !mayReach(access, data.home.id))
      return socket.close(RelayClose.refused);
    data.token = token;
    data.expiresAt = access.expiresAt;
  }

  #fromApp(socket: ServerWebSocket<SocketData>, message: Uint8Array) {
    const { data } = socket;
    if (data.kind !== 'app' || !data.home) return socket.close(RelayClose.refused);
    const { socket: home } = data.home;
    if (home.getBufferedAmount() > homeWaits) return socket.close(RelayClose.tooMuch);
    home.sendBinary(packRelay(Kind.DATA, data.connection, message));
  }

  #fromHome(socket: ServerWebSocket<SocketData>, message: Uint8Array) {
    const { home } = socket.data;
    if (!home) return socket.close(RelayClose.refused);
    let read: ReturnType<typeof unpackRelay>;
    try {
      read = unpackRelay(message);
    } catch {
      return socket.close(RelayClose.refused);
    }
    // It may have left a moment ago.
    const app = home.apps.get(read.connection);
    if (!app) return;
    if (read.kind === Kind.CLOSED) app.close(1000);
    else if (app.getBufferedAmount() > appWaits) app.close(RelayClose.tooMuch);
    else app.sendBinary(read.content);
  }

  #letIn(data: SocketData): void {
    clearTimeout(data.hello);
    data.hello = undefined;
    this.#strangers--;
  }

  #closed({ data }: ServerWebSocket<SocketData>): void {
    if (!data.home) {
      clearTimeout(data.hello);
      this.#strangers--;
      return;
    }
    if (data.kind === 'app') {
      data.home.apps.delete(data.connection);
      data.home.socket.sendBinary(packRelay(Kind.CLOSED, data.connection));
      return;
    }
    if (this.#homes.get(data.home.id) === data.home) this.#homes.delete(data.home.id);
    for (const app of data.home.apps.values()) app.close(RelayClose.offline);
  }
}

const mayReach = (access: LinkAccess, home: string) => access.homes.some(({ id }) => id === home);
