// SPDX-License-Identifier: Apache-2.0
import type { Scope } from 'hestia-protocol';
import { apiOf } from './api.ts';
import { type Envelopes, envelopesOf } from './envelopes.ts';
import { type OnChange, onChangeOf } from './events.ts';
import { HestiaError, sender } from './http.ts';
import { OAuth, type SignInResult } from './oauth.ts';
import { type Records, recordsOf } from './records.ts';
import { indexedDbStore, type Locks, pageLocks, type TokenStore } from './store.ts';

export interface HestiaOptions {
  /** The server's address, such as `https://hestia.example`. */
  server: string;
  /** `name` is what the person reads when they decide, `domain` where the data lives, such as `example.notes`. */
  app: { name: string; domain: string };
  scopes: Scope[];
  /** Where Hestia sends the person back to. Default: this page, without query and hash. */
  redirectUri?: string;
  /** Default: IndexedDB. */
  store?: TokenStore;
  fetch?: typeof fetch;
  /** Default: Web Locks. */
  locks?: Locks;
}

export interface Hestia {
  /** Registers the app if needed, then leaves the page for Hestia. */
  signIn(): Promise<void>;
  /** Call it once on every page load: it picks up Hestia's answer if the address holds one. */
  completeSignIn(): Promise<SignInResult>;
  /** Whether there is an access to use. The server is not asked. */
  signedIn(): Promise<boolean>;
  /** Ends the access, or at least forgets it on this device if the server does not answer within five seconds. */
  signOut(): Promise<void>;
  readonly records: Records;
  readonly envelopes: Envelopes;
  /**
   * Calls the listener whenever something may have changed on the server: at the start, after a write of any device,
   * this one included, and when the page or the network comes back. Then ask `records.changes`. Returns what ends it. It
   * ends by itself with the access.
   */
  readonly onChange: OnChange;
}

/** Connects an app to one server. Throws a HestiaError if the address cannot be one. */
export function createHestia(options: HestiaOptions): Hestia {
  const fetchWith = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const send = sender(fetchWith);
  const oauth = new OAuth({
    server: originOf(options.server),
    app: options.app,
    scopes: options.scopes,
    redirectUri: options.redirectUri,
    store: options.store ?? indexedDbStore,
    locks: options.locks ?? globalThis.navigator?.locks ?? pageLocks(),
    send,
  });
  const api = apiOf(oauth, send);
  return {
    signIn: () => oauth.signIn(),
    completeSignIn: () => oauth.completeSignIn(),
    signedIn: async () => (await oauth.tokens()) !== undefined,
    signOut: () => oauth.signOut(),
    records: recordsOf(api),
    envelopes: envelopesOf(api),
    onChange: onChangeOf(oauth, fetchWith),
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
