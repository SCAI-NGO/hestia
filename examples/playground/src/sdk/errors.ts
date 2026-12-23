// SPDX-License-Identifier: Apache-2.0
import { HestiaError } from 'hestia-client';

/** An error as the person should read it. `code` says what an app can do about it. */
export function inWords(error: unknown): string {
  if (error instanceof HestiaError) {
    switch (error.code) {
      case 'signed_out':
        return 'Your access has ended. Connect again.';
      case 'unreachable':
        return 'The server cannot be reached. Check the address, or try again in a moment.';
      case 'too_large':
        return 'This is too large for the server.';
      default:
        return error.message;
    }
  }
  console.error(error);
  return 'Something went wrong in this app. Reload the page and try again.';
}
