// SPDX-License-Identifier: Apache-2.0
import {
  createHestia,
  type Hestia,
  HestiaError,
  type TokenStore,
  type VaultState,
} from 'hestia-client';
import { inWords } from './errors.ts';

/** The address the person has gone to, kept for the way there and back. It belongs to this tab alone. */
const pendingKey = 'server';

export interface Connection {
  readonly hestia: Hestia;
  readonly server: string;
  readonly signedIn: boolean;
  /** Always 'none' or 'locked' here: an open vault does not outlive a page. */
  readonly vault: VaultState;
  /** Why coming back from Hestia did not work, for the person to read. */
  readonly problem?: string;
}

export type Create = (server: string) => Hestia;

/**
 * How this app introduces itself. A real app needs `server` to `collections` only: `store` is here because one
 * browser plays several devices, `fetch` because the page shows what is sent.
 */
export const creator =
  (store: TokenStore, fetchWith: (url: string, init: RequestInit) => Promise<Response>): Create =>
  (server) =>
    createHestia({
      server,
      app: { name: 'Playground', domain: 'example.playground' },
      scopes: ['records', 'blobs', 'link', 'proxy'],
      collections: ['notes', 'files'],
      store,
      fetch: fetchWith as typeof fetch,
    });

/** Step 1: leaves the page. Hestia asks the person and sends them back here. */
export async function connect(create: Create, server: string): Promise<void> {
  const hestia = create(server);
  sessionStorage.setItem(pendingKey, server);
  await hestia.signIn();
}

/** Step 2, once on every page load and before anything is drawn: the answer in the address works only once. */
export async function openConnection(create: Create, storage: TokenStore): Promise<Connection> {
  const pending = sessionStorage.getItem(pendingKey);
  const kept = await storage.get('server');
  const server = pending ?? (typeof kept === 'string' ? kept : 'http://localhost:8080');
  const hestia = create(server);
  let problem: string | undefined;
  try {
    const result = await hestia.completeSignIn(); // 'signed-in' | 'declined' | 'nothing-to-do'
    if (result === 'signed-in') await storage.set('server', server);
    if (result === 'declined') problem = 'You declined, so nothing was connected.';
    // With nothing to do the person may have pressed Back, and can still go forward and allow it.
    if (result !== 'nothing-to-do') sessionStorage.removeItem(pendingKey);
  } catch (error) {
    problem = inWords(error);
    // The answer is still in the address then, and a reload can use it.
    const again = error instanceof HestiaError && error.code === 'unreachable';
    if (!again) sessionStorage.removeItem(pendingKey);
  }
  const signedIn = await hestia.signedIn();
  const vault = await hestia.vault.state();
  return { hestia, server, signedIn, vault, ...(problem && { problem }) };
}
