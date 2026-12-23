// SPDX-License-Identifier: Apache-2.0
import { HestiaError, type HestiaErrorCode } from 'hestia-client';

/**
 * The SDK's messages are written for people. These say more about what to do in this app.
 */
const words: Partial<Record<HestiaErrorCode, string>> = {
  signed_out: 'Your access has ended. Connect again.',
  unreachable: 'The server cannot be reached. Check the address, or try again in a moment.',
  full: 'There is no room left. Delete something here or in another app, or ask whoever runs the server.',
  vault_exists:
    'You already have a vault on this server. Add this device from another one, or use your recovery key.',
  key_changed:
    'Another device has changed the key. Bring the new one here with a code or the new recovery key.',
  other_vault:
    'The key on this device is for other data than you are signed in to now. Nothing was read or written.',
};

/** What the app itself has to tell the person. */
export class Told extends Error {}

/** An error as the person should read it. `code` says what an app can do about it. */
export function inWords(error: unknown): string {
  if (error instanceof HestiaError) return words[error.code] ?? error.message;
  // How a `fetch` through the SDK fails: as the browser's own does, with the reason inside.
  if (error instanceof TypeError && error.cause instanceof HestiaError) return error.cause.message;
  if (error instanceof Told) return error.message;
  // Not a fault: the person has stopped it.
  if (error instanceof DOMException && error.name === 'AbortError') return 'Stopped.';
  console.error(error);
  return 'Something went wrong in this app. Reload the page and try again.';
}
