// SPDX-License-Identifier: AGPL-3.0-only

// For tests only: a server in a folder of its own, and a browser's side of setting up and signing in.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { client } from '@serenity-kit/opaque';
import { keyStretching, LoginStartResponse, SetupStartResponse } from 'hestia-protocol';
import * as v from 'valibot';
import { createApp } from './app.ts';
import { issueSetupToken } from './auth/setup-token.ts';
import { BlobStore } from './blobs/store.ts';
import { loadConfig } from './config.ts';
import { openControl } from './db/control.ts';
import { TenantPool } from './db/pool.ts';
import { Signals } from './events/signals.ts';

export const origin = 'https://hestia.example';
export const password = 'synthetic correct horse battery staple';

export class TestServer {
  /** Milliseconds, moved by hand. */
  time = Date.parse('2037-03-02T12:00:00Z');
  readonly dir = mkdtempSync(join(tmpdir(), 'hestia-app-'));
  readonly #env: Record<string, string>;
  readonly #origin: string;
  readonly #pagesDir: string | undefined;
  #running: ReturnType<TestServer['start']>;

  constructor(env: Record<string, string> = {}, pagesDir?: string) {
    this.#pagesDir = pagesDir;
    this.#env = {
      HESTIA_PUBLIC_URL: origin,
      HESTIA_DATA_DIR: this.dir,
      HESTIA_DISK_RESERVE_BYTES: '0',
      ...env,
    };
    this.#origin = loadConfig(this.#env).publicUrl.origin;
    this.#running = this.start();
  }

  private start() {
    const config = loadConfig(this.#env);
    const control = openControl(config.dataDir);
    const tenants = new TenantPool(config.dataDir);
    const signals = new Signals();
    const blobs = new BlobStore(config.dataDir, tenants, () => this.time);
    blobs.cleanUp();
    const setupToken = issueSetupToken(control);
    const app = createApp({
      config,
      control,
      tenants,
      signals,
      blobs,
      now: () => this.time,
      pagesDir: this.#pagesDir,
    });
    return { config, control, tenants, signals, blobs, setupToken, app };
  }

  get config() {
    return this.#running.config;
  }
  get control() {
    return this.#running.control;
  }
  get tenants() {
    return this.#running.tenants;
  }
  get signals() {
    return this.#running.signals;
  }
  get blobs() {
    return this.#running.blobs;
  }
  /** Everything the server answers, middleware included. */
  get routes() {
    return this.#running.app.routes;
  }
  get setupToken() {
    return this.#running.setupToken ?? '';
  }

  /** What a restart of the process does: everything in memory is gone, the folder stays. */
  restart(): void {
    this.#close();
    this.#running = this.start();
  }

  stop(): void {
    this.#close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  #close(): void {
    this.signals.close();
    this.tenants.close();
    this.control.close();
  }

  async get(path: string, headers: Record<string, string> = {}, address?: string) {
    return this.#running.app.request(path, { headers }, { address });
  }

  post(path: string, body: unknown = {}, headers: Record<string, string> = {}, address?: string) {
    return this.postRaw(path, JSON.stringify(body), headers, address);
  }

  async postRaw(
    path: string,
    body: string,
    headers: Record<string, string> = {},
    address?: string,
  ) {
    const all = { 'Content-Type': 'application/json', Origin: this.#origin, ...headers };
    return this.#running.app.request(path, { method: 'POST', headers: all, body }, { address });
  }

  async postWithoutOrigin(path: string, body: unknown = {}) {
    return this.request(path, { method: 'POST', body: JSON.stringify(body) });
  }

  async request(path: string, init: RequestInit) {
    return this.#running.app.request(path, init);
  }

  startSetup(setupToken = this.setupToken, username = 'chris') {
    const { registrationRequest } = client.startRegistration({ password });
    return this.post('/auth/setup/start', { setupToken, username, registrationRequest });
  }

  /** The body of `setup/finish`, ready to send. */
  async prepareSetup(username = 'chris') {
    const { registrationRequest, clientRegistrationState } = client.startRegistration({ password });
    const started = await this.post('/auth/setup/start', {
      setupToken: this.setupToken,
      username,
      registrationRequest,
    });
    const { flowId, registrationResponse } = v.parse(SetupStartResponse, await started.json());
    const { registrationRecord } = client.finishRegistration({
      keyStretching,
      password,
      clientRegistrationState,
      registrationResponse,
    });
    return { flowId, registrationRecord };
  }

  /** Creates the account; the answer signs the person in. */
  async setUp(username = 'chris') {
    return this.post('/auth/setup/finish', await this.prepareSetup(username));
  }

  /** The body of `login/finish`, ready to send. */
  async prepareSignIn(username = 'chris', withPassword = password) {
    const { startLoginRequest, clientLoginState } = client.startLogin({ password: withPassword });
    const started = await this.post('/auth/login/start', { username, startLoginRequest });
    const { flowId, loginResponse } = v.parse(LoginStartResponse, await started.json());
    const finished = client.finishLogin({
      keyStretching,
      clientLoginState,
      loginResponse,
      password: withPassword,
    });
    // With a wrong password the browser already notices; an attacker would send something anyway.
    const finishLoginRequest =
      finished?.finishLoginRequest ?? Buffer.alloc(64).toString('base64url');
    return { flowId, finishLoginRequest };
  }

  async signIn(username = 'chris', withPassword = password) {
    return this.post('/auth/login/finish', await this.prepareSignIn(username, withPassword));
  }
}

/** The `Cookie` header a browser would send after `response`. */
export function cookieFrom(response: Response): string {
  return response.headers.get('Set-Cookie')?.split(';', 1)[0] ?? '';
}
