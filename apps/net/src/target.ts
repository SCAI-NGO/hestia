// SPDX-License-Identifier: AGPL-3.0-only

import { isIP } from 'node:net';
import { isBlocked } from './addresses.ts';

export interface Target {
  readonly url: URL;
  /** What a person approves: protocol, name and port. */
  readonly origin: string;
}

/** Where an app wants to go, or null if no proxy goes there. The addresses behind the name are another question. */
export function parseTarget(raw: string): Target | null {
  const url = URL.parse(raw);
  if (url?.protocol !== 'https:' || url.username || url.password) return null;
  // With and without the dot it is the same place, and it has to be the same to whoever approves it.
  url.hostname = url.hostname.replace(/\.$/, '');
  url.hash = '';
  return { url, origin: url.origin };
}

/** What a person is asked to approve: an address without a path. Null if it is none, or cannot be on the internet. */
export function parseOrigin(raw: string): string | null {
  const target = parseTarget(raw);
  if (!target || target.url.href !== `${target.origin}/`) return null;
  const host = target.url.hostname.replace(/^\[(.*)\]$/, '$1');
  return isIP(host) && isBlocked(host) ? null : target.origin;
}
