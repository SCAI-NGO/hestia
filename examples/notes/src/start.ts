// SPDX-License-Identifier: Apache-2.0
import { type Hestia, HestiaError, type Vault, type VaultState } from 'hestia-client';
import type { Keeper } from './keeper.ts';
import { NoteStore } from './note.ts';

const defaultServer = 'http://localhost:8080';
// For the way to Hestia and back. In sessionStorage: they belong to this tab alone.
/** The text on the page, encrypted, until the server is known to have it or the person takes another one. */
const draftKey = 'draft';
/** The address the person has gone to. It replaces the one from before only if they come back signed in. */
const pendingKey = 'server';

export interface Message {
  readonly tone: 'status' | 'alert';
  readonly text: string;
}

export interface Started {
  readonly server: string;
  /** What the address field offers: the last one tried, or else `server`. */
  readonly suggestion: string;
  readonly connected: boolean;
  readonly message: Message | null;
  readonly vault: Vault;
  readonly vaultState: VaultState;
  readonly store: NoteStore;
  /** Leaves the page for the server at `address`. */
  connect(address: string, text: string): Promise<void>;
  disconnect(): Promise<void>;
  /** What was on the page when the person left for the server, '' if nothing. Needs the vault to be unlocked. */
  draft(): Promise<string>;
  forgetDraft(): void;
}

/** What has to happen once per page load, before React draws anything. */
export async function start(
  keeper: Keeper,
  connectTo: (server: string) => Hestia,
): Promise<Started> {
  let message: Message | null = null;
  /** What has become of a sign-in under way. After `again` the next page load can still complete it. */
  const complete = async (hestia: Hestia): Promise<'none' | 'done' | 'again'> => {
    try {
      const result = await hestia.completeSignIn();
      if (result === 'signed-in' && pending !== null) await keeper.update('server', () => pending);
      if (result === 'declined') {
        message = { tone: 'status', text: 'You declined, so nothing was connected.' };
      }
      return result === 'nothing-to-do' ? 'none' : 'done';
    } catch (error) {
      message = { tone: 'alert', text: inWords(error) };
      return error instanceof HestiaError && error.code === 'unreachable' ? 'again' : 'done';
    }
  };
  const pending = sessionStorage.getItem(pendingKey);
  // Without an answer it stays pending: the person may have pressed Back, and can still go forward and allow it.
  const outcome = pending === null ? 'none' : await complete(connectTo(pending));
  if (outcome === 'done') sessionStorage.removeItem(pendingKey);

  const server = (await keeper.get('server')) ?? defaultServer;
  const hestia = connectTo(server);
  const { vault } = hestia;
  if (outcome === 'none') await complete(hestia);

  return {
    server,
    suggestion: pending ?? server,
    connected: await hestia.signedIn(),
    message,
    vault,
    vaultState: await vault.state(),
    store: new NoteStore(keeper, hestia.records),
    async draft() {
      const kept = sessionStorage.getItem(draftKey);
      if (kept === null) return '';
      // Only read: until the server has it, it may be the only copy.
      return vault.open(draftKey, Uint8Array.fromBase64(kept)).then(String, () => '');
    },
    async connect(address, text) {
      const chosen = connectTo(address);
      sessionStorage.setItem(pendingKey, address);
      // Browsers write this to the disk as well, so not as it is.
      if (text) sessionStorage.setItem(draftKey, (await vault.seal(draftKey, text)).toBase64());
      // Still locked, so nobody has read it yet: then it stays.
      else if ((await vault.state()) === 'unlocked') sessionStorage.removeItem(draftKey);
      await chosen.signIn();
    },
    disconnect: () => hestia.signOut(),
    forgetDraft: () => sessionStorage.removeItem(draftKey),
  };
}

/** An error as the person should read it. */
export function inWords(error: unknown): string {
  if (error instanceof HestiaError) {
    switch (error.code) {
      case 'signed_out':
        return 'Your access has ended. Connect again; what you typed is kept.';
      case 'unreachable':
        return 'The server cannot be reached. Check the address, or try again in a moment.';
      default:
        return error.message;
    }
  }
  console.error(error);
  return 'Something went wrong in this app. Reload the page and try again.';
}
