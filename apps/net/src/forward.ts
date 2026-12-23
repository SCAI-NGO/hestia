// SPDX-License-Identifier: AGPL-3.0-only

// After Chatsundere's (apps/proxy-service/src/egress/target.ts at 3c9a55b).
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isBlocked } from './addresses.ts';

/** The name leads to an address no proxy may reach. */
export class NotAllowed extends Error {
  override readonly name = 'NotAllowed';
}
/** Nobody is there, or not who was asked for. */
export class Unreachable extends Error {
  override readonly name = 'Unreachable';
}

export interface Forward {
  /** From `parseTarget`. */
  readonly url: URL;
  readonly method: string;
  /** From `passOn`. A body in pieces needs its `Content-Length` again, or it is sent without one. */
  readonly headers: Headers;
  readonly body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | null;
  readonly signal: AbortSignal;
}

export interface ForwarderOptions {
  lookup: (name: string) => Promise<string[]>;
  isBlocked: (ip: string) => boolean;
  /** Instead of the authorities this system trusts. */
  ca: string;
}

// The connection never came about, so nothing was sent and the next address can be tried.
const notConnected =
  /^(ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL|EAFNOSUPPORT|ConnectionRefused|FailedToOpenSocket)$/;

/** Makes calls on somebody's behalf. The options are for tests. */
export class Forwarder {
  readonly #lookup: ForwarderOptions['lookup'];
  readonly #isBlocked: ForwarderOptions['isBlocked'];
  readonly #ca: string | undefined;

  constructor(options: Partial<ForwarderOptions> = {}) {
    this.#lookup = options.lookup ?? lookUp;
    this.#isBlocked = options.isBlocked ?? isBlocked;
    this.#ca = options.ca;
  }

  /**
   * Looks the name up once, checks everything it leads to and connects to exactly that, so that the name cannot lead
   * elsewhere in between. Redirects come back to the caller: where they lead has to be approved and checked as well.
   * Throws `NotAllowed`, `Unreachable`, or the signal's reason.
   */
  async forward({ url, method, headers, body, signal }: Forward): Promise<Response> {
    const name = url.hostname.replace(/^\[(.*)\]$/, '$1');
    const addresses = isIP(name) ? [name] : await this.#lookup(name).catch(() => []);
    if (addresses.length === 0) throw new Unreachable('No such name');
    // One is enough: whoever set it up like that has something in mind.
    if (addresses.some((address) => this.#isBlocked(address))) throw new NotAllowed('Not public');
    const sent = new Headers(headers);
    sent.set('Host', url.host);
    // Many containers have no IPv6, whatever the name says.
    for (const address of addresses.sort((a, b) => isIP(a) - isIP(b))) {
      signal.throwIfAborted();
      const place = new URL(url);
      place.hostname = isIP(address) === 6 ? `[${address}]` : address;
      const init: BunFetchRequestInit = {
        method,
        headers: sent,
        body,
        redirect: 'manual',
        signal,
        // The certificate has to be for the name, not for the address. An address by itself is not sent as a name.
        tls: {
          ...(!isIP(name) && { serverName: name }),
          ...(this.#ca !== undefined && { ca: this.#ca }),
        },
        // A model may think for longer than Bun would wait.
        ...{ timeout: false, duplex: 'half' },
      };
      try {
        return await fetch(place, init);
      } catch (error) {
        signal.throwIfAborted();
        if (!notConnected.test(String((error as { code?: unknown }).code))) break;
      }
    }
    // Without the reason, which has the address in it.
    throw new Unreachable('No answer');
  }
}

/** Every address of a name. */
export const lookUp = async (name: string) =>
  (await lookup(name, { all: true })).map(({ address }) => address);
