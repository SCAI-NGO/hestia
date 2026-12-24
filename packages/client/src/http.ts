// SPDX-License-Identifier: Apache-2.0

import type { VaultErrorCode } from 'hestia-vault';

export type HestiaErrorCode =
  /** Connect again. */
  | 'signed_out'
  /** Try again later: nothing is wrong with the request. */
  | 'unreachable'
  | 'refused'
  /** There is no room left, for this person or on the server. Deleting makes some. */
  | 'full'
  /** The program at home is not running, or has no connection. */
  | 'home_offline'
  /** The link was removed at home, or this service is no longer part of it. */
  | 'not_linked'
  /** The person has not allowed this address yet: `ask` of the same route asks. */
  | 'target_not_approved'
  | VaultErrorCode;

/** The only error the SDK throws on purpose. Its message is for people and never holds a token. */
export class HestiaError extends Error {
  override readonly name = 'HestiaError';
  readonly code: HestiaErrorCode;
  /** The HTTP status, if there was an answer. */
  readonly status?: number;

  constructor(code: HestiaErrorCode, message: string, status?: number) {
    super(message);
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** `text` from the server if it is fit to be shown. Whatever is as long as a token might be one. */
export const shown = (text: unknown): string | undefined =>
  typeof text === 'string' && text !== '' && !/\S{40}/.test(text) ? text : undefined;

export interface Request {
  readonly method: string;
  readonly headers?: Record<string, string>;
  readonly body?: BodyInit | null | undefined;
  /** For the whole answer, the transfer included. */
  readonly timeoutMs?: number;
  /** Gives up when the app does. What is thrown then is the signal's reason. */
  readonly signal?: AbortSignal | undefined;
}
/** Short, because a renewal holds up the other tabs for as long as it waits. */
const defaultTimeoutMs = 30_000;

export type Send = (url: string, request: Request) => Promise<Response>;

/** Makes the one function all requests go through. It returns whole answers and throws `unreachable` without one. */
export function sender(fetchWith: (url: string, init: RequestInit) => Promise<Response>): Send {
  return async (url, request) => {
    const { method, headers = {}, body: content = null, timeoutMs = defaultTimeoutMs } = request;
    const signals = [AbortSignal.timeout(timeoutMs), ...(request.signal ? [request.signal] : [])];
    let response: Response;
    let body: ArrayBuffer;
    try {
      // A redirect would carry what is sent to an address nobody has checked.
      response = await fetchWith(url, {
        method,
        headers,
        body: content,
        redirect: 'manual',
        signal: AbortSignal.any(signals),
      });
      // Read here, since the connection can still break in the middle.
      body = await response.arrayBuffer();
    } catch {
      request.signal?.throwIfAborted();
      throw new HestiaError('unreachable', 'The server cannot be reached.');
    }
    const { status } = response;
    // Out of room: nothing that trying again would mend.
    if (status >= 500 && status !== 507) {
      throw new HestiaError('unreachable', 'The server is not working at the moment.', status);
    }
    // Browsers give a redirect that was not followed the status 0.
    if (status < 200 || (status >= 300 && status < 400)) {
      throw new HestiaError('refused', 'The server refers to another address. Use that one.');
    }
    return new Response(body.byteLength > 0 ? body : null, { status, headers: response.headers });
  };
}
