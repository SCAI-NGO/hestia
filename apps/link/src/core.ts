// SPDX-License-Identifier: AGPL-3.0-only
import { HomeAccess, LinkAccess } from 'hestia-protocol';
import * as v from 'valibot';

/**
 * What the relay asks. It has no rights of its own: it shows core the very token it was given, and core answers what
 * the owner of that token may know. Null means refused; it throws if there was no answer.
 */
export interface Core {
  app(token: string): Promise<LinkAccess | null>;
  home(credential: string): Promise<HomeAccess | null>;
}

export function coreAt(address: string): Core {
  const ask = async <S extends v.GenericSchema>(path: string, token: string, schema: S) => {
    // A header cannot hold it, so nobody has made it.
    if (!/^[\w.~+/=-]{1,4096}$/.test(token)) return null;
    const response = await fetch(address + path, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (response.status !== 200) throw new Error(`core answered ${response.status}`);
    return v.parse(schema, await response.json());
  };
  return {
    app: (token) => ask('/api/v1/link/homes', token, LinkAccess),
    home: (credential) => ask('/link/home', credential, HomeAccess),
  };
}
