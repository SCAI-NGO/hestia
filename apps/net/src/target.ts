// SPDX-License-Identifier: AGPL-3.0-only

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
