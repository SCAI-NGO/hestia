// SPDX-License-Identifier: AGPL-3.0-only

// A Hestia of its own for one test: the real server on a fresh folder, and the built example apps on other
// origins. Without Caddy and Docker, which tools/compose-check.sh covers.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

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
  readonly #port: number;
  readonly #apps: readonly Server[];
  #core: ChildProcess | undefined;
  #output = '';

  private constructor(port: number, apps: readonly [Server, Server, Server]) {
    this.#port = port;
    this.url = `http://localhost:${port}`;
    this.#apps = apps;
    this.app = addressOf(apps[0]);
    this.secondApp = addressOf(apps[1]);
    this.playground = addressOf(apps[2]);
  }

  /** `slot` is a number no other test has at the same time. `secondDomain` is where the second app keeps its data. */
  static async start(slot: number, secondDomain = appDomain): Promise<Stack> {
    // Below the ports a system hands out by itself, or another process could take it before the server does.
    const port = await freePort(20_000 + slot * 100);
    const stack = new Stack(port, [
      await serveApp(notes),
      await serveApp(notes, secondDomain),
      await serveApp(playground),
    ]);
    try {
      await stack.#startCore();
    } catch (error) {
      await stack.stop();
      throw error;
    }
    return stack;
  }

  async #startCore(): Promise<void> {
    const core = spawn('bun', ['src/main.ts'], {
      cwd: join(root, 'apps/core'),
      env: {
        PATH: process.env.PATH,
        HESTIA_PUBLIC_URL: this.url,
        HESTIA_PORT: String(this.#port),
        HESTIA_DATA_DIR: this.#dir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.#core = core;
    const before = this.#output.length;
    await new Promise<void>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        this.#output += chunk;
        if (this.#output.slice(before).includes('listening on port')) resolve();
      };
      core.stdout.on('data', read);
      core.stderr.on('data', read);
      core.on('error', reject);
      core.on('exit', () => reject(new Error(`The server did not start: ${this.#output}`)));
    });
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
    await this.#end('SIGTERM');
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
    await this.#end('SIGKILL');
    for (const app of this.#apps) {
      app.close();
      app.closeAllConnections();
    }
    rmSync(this.#dir, { recursive: true, force: true });
  }

  async #end(signal: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    const core = this.#core;
    if (!core || core.exitCode !== null || core.signalCode !== null) return;
    const ended = new Promise((resolve) => core.once('close', resolve));
    core.kill(signal);
    await ended;
  }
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

const addressOf = (server: Server) => `http://localhost:${(server.address() as AddressInfo).port}`;

function listen(server: Server, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function freePort(from: number): Promise<number> {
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
