// SPDX-License-Identifier: AGPL-3.0-only
import { passBack, passOn } from 'hestia-net';

/** Something at home that apps may use, as its owner entered it. */
export interface ServiceEntry {
  id: string;
  name: string;
  /** Everything an app asks for lies below it. */
  address: string;
  classes: string[];
  /** Sent along with every request, such as the service's own key. Apps never see it. */
  header?: { name: string; value: string };
}

/**
 * Where clouds hand out the machine's own credentials to whoever asks. Not all link-local addresses: under rootless
 * Podman the computer itself is 169.254.1.2.
 */
const metadata = new Set([
  '169.254.169.254',
  '169.254.170.2',
  '169.254.170.23',
  '100.100.100.200',
  '[fd00:ec2::254]',
  '[::ffff:a9fe:a9fe]',
  '[::ffff:a9fe:aa02]',
  '[::ffff:a9fe:aa17]',
  '[::ffff:6464:64c8]',
  'metadata.google.internal',
]);

const withoutSlash = (text: string) => text.replace(/\/+$/, '');

/** The address as it is kept, or null if it cannot be one. */
export function serviceAddress(text: string): string | null {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null;
  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return null;
  // The browser's rules have spelled out numbers and shortened addresses by now.
  if (metadata.has(url.hostname.replace(/\.$/, ''))) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.origin + (url.pathname === '/' ? '' : url.pathname);
}

/** Joins the two, or null if the path would leave the address. `/` is the address itself, with or without its slash. */
export function resolveIn(address: string, path: string): URL | null {
  const whole = /^\/([?#]|$)/.test(path) ? address + path.slice(1) : withoutSlash(address) + path;
  if (!path.startsWith('/') || !URL.canParse(whole)) return null;
  const base = new URL(address);
  const url = new URL(whole);
  url.hash = '';
  const below = withoutSlash(base.pathname);
  if (url.origin !== base.origin) return null;
  if (url.pathname !== below && !url.pathname.startsWith(`${below}/`)) return null;
  return walksUp(url.pathname) ? null : url;
}

/** `%2e%2e%2f` is an ordinary name for a URL, but some servers decode it first, even twice, and then walk up. */
function walksUp(path: string): boolean {
  let read = path;
  // Behind a `;` some of them see a parameter, and `..` before it.
  for (let round = 0; round < 5; round++) {
    if (/(^|[/\\])\.\.([/\\;]|$)/.test(read)) return true;
    const before = read;
    read = read.replace(/%(2e|2f|5c|3b|25)/gi, (_, code) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    );
    if (read === before) return false;
  }
  // Nobody packs an honest name that often.
  return true;
}

/** What the service gets. Throws for what cannot be a header. */
export function requestHeaders(service: ServiceEntry, headers: [string, string][]): Headers {
  const passed = passOn(headers);
  if (service.header) passed.set(service.header.name, service.header.value);
  return passed;
}

/**
 * Where a redirect leads, as the app can follow it: a path below the service, or somewhere else altogether. Services
 * name their real address there, which stays at home. So null for a place on the same machine the app cannot reach.
 */
function placeFor(location: string, asked: URL, address: string): string | null {
  if (!URL.canParse(location, asked.href)) return location;
  const { origin, hostname, pathname, search, hash, href } = new URL(location, asked);
  const base = new URL(address);
  const below = withoutSlash(base.pathname);
  if (hostname !== base.hostname) return href;
  if (origin !== base.origin || !pathname.startsWith(`${below}/`)) return null;
  return pathname.slice(below.length) + search + hash;
}

/** What the app gets. `asked` is where the answer comes from. */
export function answerHeaders(headers: Headers, asked: URL, address: string): [string, string][] {
  return passBack(headers).flatMap(([name, value]): [string, string][] => {
    const told = name.toLowerCase() === 'location' ? placeFor(value, asked, address) : value;
    return told === null ? [] : [[name, told]];
  });
}
