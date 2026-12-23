// SPDX-License-Identifier: AGPL-3.0-only
import { ProxyAccess } from 'hestia-protocol';
import * as v from 'valibot';

const path = '/api/v1/proxy/targets';

export interface CoreAnswer {
  /** What the owner of the token may reach. Missing if core refuses, with its reason in `refusal`. */
  readonly access?: ProxyAccess;
  readonly refusal?: Response;
  /** The app's address, if it may read answers. Core knows that, as for all of the API. */
  readonly allowedOrigin: string | null;
}

/**
 * What the proxy asks. It has no rights of its own: it shows core the very token it was given, and core answers what
 * the owner of that token may do. Everything here throws if core gives no proper answer.
 */
export interface Core {
  ask(authorization: string | null, origin: string | null): Promise<CoreAnswer>;
  /** Whether a page there may read answers; its address if so. */
  allows(origin: string): Promise<string | null>;
}

export function coreAt(address: string): Core {
  const send = (method: string, headers: Record<string, string>) =>
    fetch(address + path, {
      method,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
  const allowedBy = (response: Response) => response.headers.get('Access-Control-Allow-Origin');
  return {
    async ask(authorization, origin) {
      const response = await send('GET', {
        ...(authorization !== null && { Authorization: authorization }),
        ...(origin !== null && { Origin: origin }),
      });
      const allowedOrigin = allowedBy(response);
      if (response.status >= 400 && response.status < 500) {
        return { refusal: response, allowedOrigin };
      }
      if (response.status !== 200) throw new Error(`core answered ${response.status}`);
      return { access: v.parse(ProxyAccess, await response.json()), allowedOrigin };
    },
    allows: async (origin) =>
      allowedBy(await send('OPTIONS', { Origin: origin, 'Access-Control-Request-Method': 'GET' })),
  };
}
