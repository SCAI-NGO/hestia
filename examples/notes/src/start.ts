// SPDX-License-Identifier: Apache-2.0
import { type Hestia, HestiaError } from 'hestia-client';
import type { Keeper } from './keeper.ts';
import { NoteStore } from './note.ts';
import { createVault, importVaultKey, openVault, VaultError } from './vault.ts';

const defaultServer = 'http://localhost:8080';
/** Text typed but not saved, for the way to Hestia and back. In sessionStorage: it belongs to this tab alone. */
const draftKey = 'draft';

export interface Message {
  readonly tone: 'status' | 'alert';
  readonly text: string;
}

export interface Started {
  readonly server: string;
  readonly connected: boolean;
  readonly message: Message | null;
  readonly draft: string;
  readonly store: NoteStore;
  /** Leaves the page for the server at `address`. */
  connect(address: string, draft: string): Promise<void>;
  disconnect(): Promise<void>;
}

/** What has to happen once per page load, before React draws anything. */
export async function start(
  keeper: Keeper,
  connectTo: (server: string) => Hestia,
): Promise<Started> {
  const { id, key } = createVault();
  const made = { id, key: await importVaultKey(key) };
  // Whichever tab comes first makes the vault; the others take that one.
  const vault = openVault(await keeper.update('vault', (kept) => kept ?? made));
  const server = (await keeper.get('server')) ?? defaultServer;
  const hestia = connectTo(server);

  let message: Message | null = null;
  try {
    if ((await hestia.completeSignIn()) === 'declined') {
      message = { tone: 'status', text: 'You declined, so nothing was connected.' };
    }
  } catch (error) {
    message = { tone: 'alert', text: inWords(error) };
  }
  const draft = sessionStorage.getItem(draftKey) ?? '';
  sessionStorage.removeItem(draftKey);

  return {
    server,
    connected: await hestia.signedIn(),
    message,
    draft,
    store: new NoteStore(vault, keeper, hestia.records),
    async connect(address, unsaved) {
      const chosen = connectTo(address);
      await keeper.update('server', () => address);
      sessionStorage.setItem(draftKey, unsaved);
      await chosen.signIn();
    },
    disconnect: () => hestia.signOut(),
  };
}

/** An error as the person should read it. */
export function inWords(error: unknown): string {
  if (error instanceof VaultError) return error.message;
  if (error instanceof HestiaError) {
    switch (error.code) {
      case 'signed_out':
        return 'Your access has ended. Connect again; what you typed is kept.';
      case 'unreachable':
        return 'The server cannot be reached. Check the address, or try again in a moment.';
      case 'too_large':
        return 'The note is too long for the server.';
      default:
        return error.message;
    }
  }
  console.error(error);
  return 'Something went wrong in this app. Reload the page and try again.';
}
