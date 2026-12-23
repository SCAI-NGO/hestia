// SPDX-License-Identifier: AGPL-3.0-only

// A Hestia of its own for one test: the real server on a fresh folder, and the built example apps on other
// origins. Without Caddy and Docker, which tools/compose-check.sh covers.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

import { type Front, serveFront } from './front.ts';

const root = join(import.meta.dirname, '..');
const notes = join(root, 'examples/notes/dist');
const playground = join(root, 'examples/playground/dist');
/** The example's domain, as it stands in its code. */
export const appDomain = 'example.notes';

export class Stack {
  /** Hestia's address. */
  readonly url: string;
  /** The example app, and the same app at another address. */
  readonly app: string;
  readonly secondApp: string;
  /** The other example app. */
  readonly playground: string;
  readonly #dir = mkdtempSync(join(tmpdir(), 'hestia-e2e-'));
  /** The server's own port: that of `url`, unless something stands in front. */
  readonly #port: number;
  readonly #group: boolean;
  readonly #servers: Server[];
  #core: ChildProcess | undefined;
  #relay: ChildProcess | undefined;
  #proxy: ChildProcess | undefined;
  #front: Front | undefined;
  #output = '';

  private constructor(
    port: number,
    corePort: number,
    group: boolean,
    apps: readonly [Server, Server, Server],
  ) {
    this.#group = group;
    this.#port = corePort;
    this.url = `http://localhost:${port}`;
    this.#servers = [...apps];
    this.app = addressOf(apps[0]);
    this.secondApp = addressOf(apps[1]);
    this.playground = addressOf(apps[2]);
  }

  /**
   * `slot` is a number no other test has at the same time. `secondDomain` is where the second app keeps its data. With
   * `relay` the home link's relay and the proxy run too, behind one address with the server, as Caddy arranges it. With
   * `group` several people can share the server.
   */
  static async start(
    slot: number,
    secondDomain = appDomain,
    relay = false,
    group = false,
  ): Promise<Stack> {
    // Below the ports a system hands out by itself, or another process could take it before the server does.
    const port = await freePort(20_000 + slot * 100);
    const corePort = relay ? await freePort(port + 1) : port;
    const stack = new Stack(port, corePort, group, [
      await serveApp(notes),
      await serveApp(notes, secondDomain),
      await serveApp(playground),
    ]);
    try {
      await stack.#startCore();
      if (relay) await stack.#startRelay(port);
    } catch (error) {
      await stack.stop();
      throw error;
    }
    return stack;
  }

  async #startCore(): Promise<void> {
    this.#core = await run('apps/core', this.#read, {
      HESTIA_PUBLIC_URL: this.url,
      HESTIA_PORT: String(this.#port),
      HESTIA_DATA_DIR: this.#dir,
      ...(this.#group && { HESTIA_GROUP: 'on', HESTIA_APP_URL: this.app }),
    });
  }

  async #startRelay(port: number): Promise<void> {
    const relayPort = await freePort(this.#port + 1);
    this.#relay = await run('apps/link', this.#read, {
      HESTIA_CORE_URL: `http://127.0.0.1:${this.#port}`,
      HESTIA_PORT: String(relayPort),
    });
    const proxyPort = await freePort(relayPort + 1);
    this.#proxy = await run(
      'apps/proxy',
      this.#read,
      { HESTIA_CORE_URL: `http://127.0.0.1:${this.#port}`, HESTIA_PORT: String(proxyPort) },
      true,
    );
    this.#front = serveFront(this.#port, relayPort, proxyPort);
    this.#servers.push(await listen(this.#front.server, port));
  }

  readonly #read = (chunk: string) => {
    this.#output += chunk;
  };

  /** All that the relay has sent, to apps and homes. Only with `relay`. */
  get relayed(): Buffer {
    return Buffer.concat(this.#front?.relayed ?? []);
  }

  /** Waits for it, since the server prints it only after it has begun to listen. */
  async setupToken(): Promise<string> {
    for (;;) {
      const token = /^Setup token: (.+)\n/m.exec(this.#output)?.[1];
      if (token) return token;
      await new Promise((resolve) => this.#core?.stdout?.once('data', resolve));
    }
  }

  /** Ends the server as an update does, and starts it again on the same data. */
  async restart(): Promise<void> {
    await end(this.#core, 'SIGTERM');
    await this.#startCore();
  }

  /** From now on requests get no answer, until `resume`. */
  pause(): void {
    this.#core?.kill('SIGSTOP');
  }

  resume(): void {
    this.#core?.kill('SIGCONT');
  }

  /** Where `text` stands, in plain or encoded: files of the data folder, or the server's output. */
  find(text: string): string[] {
    const files = readdirSync(this.#dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    const places: [string, Buffer][] = files.map((file) => [
      file.slice(this.#dir.length + 1),
      readFileSync(file),
    ]);
    places.push(['output', Buffer.from(this.#output)]);
    return places.filter(([, content]) => holds(content, text)).map(([place]) => place);
  }

  async stop(): Promise<void> {
    const programs = [this.#core, this.#relay, this.#proxy];
    await Promise.all(programs.map((program) => end(program, 'SIGKILL')));
    for (const server of this.#servers) {
      server.close();
      server.closeAllConnections();
    }
    this.#front?.end();
    rmSync(this.#dir, { recursive: true, force: true });
  }
}

/**
 * Starts one of Hestia's programs, and resolves once it says that it is ready. Its output goes to `read`. With
 * `internet` it finds the one in internet.ts.
 */
export async function run(
  folder: string,
  read: (chunk: string) => void,
  env: Record<string, string> = {},
  internet = false,
): Promise<ChildProcess> {
  const preload = internet ? ['--preload', join(import.meta.dirname, 'internet.ts')] : [];
  const program = spawn('bun', [...preload, 'src/main.ts'], {
    cwd: join(root, folder),
    env: { PATH: process.env.PATH, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  await new Promise<void>((resolve, reject) => {
    const take = (chunk: Buffer) => {
      output += chunk;
      read(String(chunk));
      if (/listening on port|is running/.test(output)) resolve();
    };
    program.stdout.on('data', take);
    program.stderr.on('data', take);
    program.on('error', reject);
    program.on('exit', () => reject(new Error(`${folder} did not start: ${output}`)));
  });
  return program;
}

export async function end(
  program: ChildProcess | undefined,
  signal: 'SIGTERM' | 'SIGKILL',
): Promise<void> {
  if (!program || program.exitCode !== null || program.signalCode !== null) return;
  const ended = new Promise((resolve) => program.once('close', resolve));
  program.kill(signal);
  await ended;
}

/** Whether `content` holds `text` as UTF-8 or UTF-16, each also as base64, base64url or hexadecimal. */
export function holds(content: Buffer, text: string): boolean {
  const bytes = [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')];
  const encoded = bytes.flatMap((form) => [
    form.toString('hex'),
    form.toString('hex').toUpperCase(),
    ...[0, 1, 2].flatMap((shift) => {
      // Base64 depends on where in its group of three a text begins. At both ends goes what its neighbours decide.
      const inside = Buffer.concat([Buffer.alloc(shift), form]).toString('base64');
      const whole = inside
        .replace(/=+$/, '')
        .slice(Math.ceil((shift * 4) / 3), Math.floor(((shift + form.length) * 4) / 3));
      return [whole, whole.replaceAll('+', '-').replaceAll('/', '_')];
    }),
  ]);
  return [...bytes, ...encoded].some((form) => content.includes(form));
}

export const addressOf = (server: Server) =>
  `http://localhost:${(server.address() as AddressInfo).port}`;

export function listen(server: Server, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

export async function freePort(from: number): Promise<number> {
  for (let port = from; port < from + 100; port++) {
    try {
      const probe = await listen(createServer(), port);
      await new Promise((resolve) => probe.close(resolve));
      return port;
    } catch {
      // Taken; the next one then.
    }
  }
  throw new Error(`No free port from ${from} on`);
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

/** An example as `pnpm build` leaves it, with the headers of its Caddyfile; the notes for the given domain. */
function serveApp(built: string, domain = appDomain): Promise<Server> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    // On the app's origin, but without the app.
    if (pathname === '/blank') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><link rel="icon" href="data:,"><title>Blank</title>');
      return;
    }
    const name = pathname === '/' ? 'index.html' : normalize(pathname);
    let content: Buffer;
    try {
      content = readFileSync(join(built, name));
    } catch {
      response.writeHead(404).end();
      return;
    }
    const type = types[extname(name)];
    if (type) response.setHeader('Content-Type', type);
    // Another app would be another build; all that matters here is the domain it asks for.
    response.end(
      extname(name) === '.js' ? content.toString().replaceAll(appDomain, domain) : content,
    );
  });
  return listen(server, 0);
}
