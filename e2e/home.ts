// SPDX-License-Identifier: AGPL-3.0-only

// What the home link's tests need besides the stack: the services at home, the program there, and an app with the
// right to reach it (home/app.ts).
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import type { App } from './home/app.ts';
import { addressOf, end, freePort, listen, run } from './stack.ts';

declare global {
  interface Window {
    app: App;
  }
}

export class Home {
  /** Its pages, over HTTPS as from another computer. */
  readonly url: string;
  readonly ollama: string;
  readonly mcp: string;
  readonly app: string;
  readonly #dir = mkdtempSync(join(tmpdir(), 'hestia-home-'));
  readonly #ports: readonly [number, number];
  readonly #services: ChildProcess;
  readonly #app: Server;
  #program: ChildProcess | undefined;
  output = '';

  private constructor(
    ports: readonly [number, number],
    services: ChildProcess,
    [ollama, mcp]: readonly [number, number],
    app: Server,
  ) {
    this.#ports = ports;
    this.url = `https://localhost:${ports[0]}`;
    this.#services = services;
    this.ollama = `http://localhost:${ollama}`;
    this.mcp = `http://localhost:${mcp}`;
    this.#app = app;
    this.app = addressOf(app);
  }

  /** `slot` as for the stack. */
  static async start(slot: number): Promise<Home> {
    const secure = await freePort(20_050 + slot * 100);
    const plain = await freePort(secure + 1);
    const services = spawn('bun', ['home/services.ts'], {
      cwd: import.meta.dirname,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const said = await new Promise<string>((resolve, reject) => {
      services.stdout.once('data', (chunk) => resolve(String(chunk)));
      services.once('exit', () => reject(new Error('The services at home did not start.')));
    });
    const [ollama = 0, mcp = 0] = (said.match(/\d+/g) ?? []).map(Number);
    const home = new Home([secure, plain], services, [ollama, mcp], await serveApp());
    try {
      await home.start();
    } catch (error) {
      await home.stop();
      throw error;
    }
    return home;
  }

  async start(): Promise<void> {
    this.#program = await run(
      'apps/sidecar',
      (chunk) => {
        this.output += chunk;
      },
      {
        HESTIA_SIDECAR_DATA: this.#dir,
        HESTIA_SIDECAR_HTTPS: `127.0.0.1:${this.#ports[0]}`,
        HESTIA_SIDECAR_HTTP: `127.0.0.1:${this.#ports[1]}`,
      },
      true,
    );
  }

  /** Ends the program, not the services. */
  end(): Promise<void> {
    return end(this.#program, 'SIGTERM');
  }

  async setupCode(): Promise<string> {
    for (;;) {
      const code = /^Setup code: (.+)\n/m.exec(this.output)?.[1];
      if (code) return code;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  async stop(): Promise<void> {
    await Promise.all([this.#program, this.#services].map((program) => end(program, 'SIGKILL')));
    this.#app.close();
    this.#app.closeAllConnections();
    rmSync(this.#dir, { recursive: true, force: true });
  }
}

const connect = 'connect-src http://localhost:* ws://localhost:*; img-src data:';
/** What docs and README of the SDK ask an app with a home link to have, and nothing beyond. */
const policies = {
  '/': `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; ${connect}`,
  // Without WebAssembly on the page, and with Trusted Types: a worker with a policy of its own does it, without network.
  '/strict': `default-src 'none'; script-src 'self'; worker-src 'self'; ${connect}; require-trusted-types-for 'script'; trusted-types lamps`,
  '/worker.js': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'",
} as const;

function serveApp(): Promise<Server> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    response.setHeader(
      'Content-Security-Policy',
      policies[pathname as keyof typeof policies] ?? policies['/'],
    );
    if (pathname === '/' || pathname === '/strict') {
      response.setHeader('Content-Type', 'text/html');
      response.end(
        '<!doctype html><link rel="icon" href="data:,"><title>Lamps</title><script type="module" src="/app.js"></script>',
      );
      return;
    }
    try {
      const file = readFileSync(join(import.meta.dirname, 'home/dist', normalize(pathname)));
      response.setHeader('Content-Type', 'text/javascript');
      response.end(file);
    } catch {
      response.writeHead(404).end();
    }
  });
  return listen(server, 0);
}

/** The program's pages, in a browser of their own: the person sits at another computer. */
export async function openPages(browser: Browser, home: Home): Promise<Page> {
  // The certificate was made a moment ago, so no browser knows it. That is what the fingerprint is for.
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(home.url);
  return page;
}
