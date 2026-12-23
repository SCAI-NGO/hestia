// SPDX-License-Identifier: Apache-2.0
import { HestiaError } from 'hestia-client';

/** What a person can do about it. Of the codes not listed here, the SDK's own message is good enough. */
const words: Record<string, string> = {
  signed_out: 'Your access has ended. Connect again.',
  unreachable: 'The server cannot be reached. Check the address, or try again in a moment.',
  too_large: 'This is too large for the server.',
  locked: 'The vault is locked. Unlock it first.',
  wrong_passphrase: 'That is not the passphrase of this device.',
  weak_passphrase: 'A passphrase needs at least 12 characters.',
  passkey_failed: 'The passkey did not work. Use your passphrase.',
  vault_exists:
    'You already have a vault on this server. Add this device from another one, or use your recovery key.',
  no_vault: 'There is no vault here yet.',
  bad_code: 'This code or key does not work: it is wrong, has been used, or has run out.',
  key_changed: 'Another device has removed this one. Add it again with a new code.',
  unreadable: 'This cannot be opened: it was changed, or written with another key.',
};

/** A mistake of the person's that the app finds by itself. Its message is for them. */
export class Mistake extends Error {}

/** An error as the person should read it. `code` says what an app can do about it. */
export function inWords(error: unknown): string {
  if (error instanceof HestiaError) return words[error.code] ?? error.message;
  if (error instanceof Mistake) return error.message;
  // Not a fault: the person has stopped it.
  if (error instanceof DOMException && error.name === 'AbortError') return 'Stopped.';
  console.error(error);
  return 'Something went wrong in this app. Reload the page and try again.';
}
