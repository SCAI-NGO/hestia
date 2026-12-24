// SPDX-License-Identifier: Apache-2.0
import { type Scope, Usage } from 'hestia-protocol';
import type { Passkeys, Stretch } from 'hestia-vault';
import { apiOf, read } from './api.ts';
import { type Blobs, blobsOf, rawBlobsOf } from './blobs.ts';
import { envelopesOf } from './envelopes.ts';
import { type OnChange, onChangeOf } from './events.ts';
import { HestiaError, sender } from './http.ts';
import { type Link, linkOf, type Service } from './link/links.ts';
import { OAuth, type SignInResult } from './oauth.ts';
import { type CorsProxy, proxyOf } from './proxy.ts';
import { rawRecordsOf } from './raw-records.ts';
import { linkCollection, type Records, recordsOf, stepsOf } from './records.ts';
import { indexedDbStore, type Locks, pageLocks, type TokenStore } from './store.ts';
import { backendOf, type Vault, vaultOf } from './vault.ts';

export interface HestiaOptions {
  /** The server's address, such as `https://hestia.example`. */
  server: string;
  /** `name` is what the person reads when they decide, `domain` where the data lives, such as `example.notes`. */
  app: { name: string; domain: string };
  /** `records` is always needed, `blobs` for files, `link` for services at the person's home, `proxy` for the server's proxy. */
  scopes: Scope[];
  /** Every collection of records the app uses, by name. The server sees no names, so it cannot list them. */
  collections: readonly string[];
  /** Where Hestia sends the person back to. Default: this page, without query and hash. */
  redirectUri?: string;
  /** Where this device keeps its access and the locked vault. Default: IndexedDB. */
  store?: TokenStore;
  fetch?: typeof fetch;
  /** Default: Web Locks. */
  locks?: Locks;
  /** Default: the browser's. */
  passkeys?: Passkeys;
  /**
   * Does the Argon2id for the passphrase, for a page whose Content Security Policy forbids WebAssembly: in a worker with
   * a policy of its own. Default: on the page.
   */
  stretch?: Stretch;
  /**
   * Gives the worker that encrypts what goes to the person's home and opens what comes, for a page whose Content
   * Security Policy forbids WebAssembly. It calls `serveNoise` from `hestia-client/noise-worker`. Asked for each
   * connection, so give the same one again; starting and ending it is up to the app. Default: on the page.
   */
  linkWorker?: () => Worker | Promise<Worker>;
}

export interface Hestia {
  /** Registers the app if needed, then leaves the page for Hestia. */
  signIn(): Promise<void>;
  /** Call it once on every page load: it picks up Hestia's answer if the address holds one. */
  completeSignIn(): Promise<SignInResult>;
  /** Whether there is an access to use. The server is not asked. */
  signedIn(): Promise<boolean>;
  /**
   * Names whose data the app reaches: the same on all of this person's devices, another one for anybody else, and
   * undefined without an access. Keep it with what the app has on the device, and compare after `completeSignIn`: if it
   * differs, somebody else has signed in, and nothing of the one must go to the other.
   */
  space(): Promise<string | undefined>;
  /**
   * Ends the access, or at least forgets it on this device if the server does not answer within five seconds. The vault
   * stays as it is: `vault.lock` closes it, `vault.forget` removes it from this device.
   */
  signOut(): Promise<void>;
  readonly vault: Vault;
  readonly records: Records;
  readonly blobs: Blobs;
  /** The person's computers at home, with the right `link`. */
  readonly link: Link;
  /**
   * What this app may use there, of the classes named, such as `llm::ollama`; without any, everything. Homes that are
   * away are left out: `link.homes` tells which.
   */
  services(classes?: readonly string[]): Promise<Service[]>;
  /**
   * How many bytes this app has stored, and how many the person may still add, null if nobody has set a limit. Once
   * there is no room, writing fails with `full`; reading and deleting go on.
   */
  usage(): Promise<Usage>;
  /** For addresses on the internet that refuse calls from a page. The person allows each of them. */
  readonly proxy: CorsProxy;
  /**
   * Calls the listener whenever something may have changed on the server: at the start, after a write of any device,
   * this one included, and when the page or the network comes back. Then ask `records.changes`. Returns what ends it. It
   * ends by itself with the access.
   */
  readonly onChange: OnChange;
}

/** What talks to the server, without the vault. Not for apps: whatever goes through here is not encrypted yet. */
export function connectionOf(
  options: Omit<HestiaOptions, 'collections' | 'passkeys' | 'stretch' | 'linkWorker'>,
) {
  const fetchWith = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const send = sender(fetchWith);
  const server = originOf(options.server);
  const store = options.store ?? indexedDbStore;
  const locks = options.locks ?? globalThis.navigator?.locks ?? pageLocks();
  const oauth = new OAuth({
    server,
    app: options.app,
    scopes: options.scopes,
    redirectUri: options.redirectUri,
    store,
    locks,
    send,
  });
  const api = apiOf(oauth, send);
  return {
    server,
    store,
    locks,
    api,
    oauth,
    fetchWith,
    signIn: () => oauth.signIn(),
    completeSignIn: () => oauth.completeSignIn(),
    signedIn: async () => (await oauth.tokens()) !== undefined,
    space: () => oauth.space(),
    signOut: () => oauth.signOut(),
    session: async () => (await oauth.tokens())?.session ?? '',
    records: rawRecordsOf(api),
    envelopes: envelopesOf(api),
    blobs: rawBlobsOf(api),
    onChange: onChangeOf(oauth, fetchWith),
  };
}

/** Connects an app to one server. Throws a HestiaError if the address cannot be one. */
export function createHestia(options: HestiaOptions): Hestia {
  const { app, scopes, collections, passkeys, stretch, linkWorker } = options;
  if (collections.some((name) => name.startsWith('hestia.'))) {
    throw new HestiaError('refused', 'Names of collections cannot begin with "hestia.".');
  }
  const connection = connectionOf(options);
  const { server, store, locks, api, oauth, envelopes, records, blobs } = connection;
  let homes: ReturnType<typeof linkOf> | undefined;
  const withBlobs = scopes.includes('blobs') ? blobs : undefined;
  const { vault, format } = vaultOf({
    // By the app's data, not by the server: the same vault can move to another one (`moveHere`).
    name: app.domain,
    appName: app.name,
    store,
    backend: backendOf(server, api, envelopes, records, withBlobs, connection),
    locks,
    ...(passkeys && { passkeys }),
    ...(stretch && { stretch }),
    onLock: () => homes?.end(),
  });
  const nextStep = stepsOf(store, locks, app.domain);
  homes = linkOf({
    api,
    oauth,
    records: recordsOf(records, [linkCollection], format, nextStep),
    worker: linkWorker,
  });
  return {
    signIn: connection.signIn,
    completeSignIn: connection.completeSignIn,
    signedIn: connection.signedIn,
    space: connection.space,
    async signOut() {
      homes?.end();
      await connection.signOut();
    },
    vault,
    records: recordsOf(records, collections, format, nextStep),
    blobs: blobsOf(api, blobs, format),
    link: homes.link,
    services: homes.services,
    usage: async () => read(await api('/usage', { method: 'GET' }), Usage),
    proxy: proxyOf({ api, oauth, scopes, homes, fetchWith: connection.fetchWith }),
    onChange: connection.onChange,
  };
}

/** A person may have typed the address, so with or without a slash at its end. */
function originOf(server: string): string {
  const url = URL.canParse(server) ? new URL(server) : null;
  const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
  const secure = url?.protocol === 'https:' || (url?.protocol === 'http:' && local);
  if (!url || !secure || url.href !== `${url.origin}/`) {
    throw new HestiaError(
      'refused',
      'The server address must look like https://hestia.example. http:// works only for this computer.',
    );
  }
  return url.origin;
}
