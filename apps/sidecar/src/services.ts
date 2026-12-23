// SPDX-License-Identifier: AGPL-3.0-only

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
  // `..%2f` is an ordinary name for a URL, but some servers decode it first and then walk up.
  if (/(^|[/\\])\.\.([/\\]|$)/.test(url.pathname.replace(/%2f/gi, '/').replace(/%5c/gi, '\\'))) {
    return null;
  }
  return url;
}

// Between two neighbours only, or about the browser and the way the request took, which is nothing for the service.
const notPassedOn =
  /^(connection|keep-alive|te|trailer|transfer-encoding|upgrade|host|content-length|accept-encoding|origin|referer|cookie|expect|forwarded|x-real-ip|(proxy|sec|x-forwarded)-.*)$/i;
const notPassedBack =
  /^(connection|keep-alive|te|trailer|transfer-encoding|upgrade|set-cookie2?|proxy-.*)$/i;

/** What the service gets. Throws for what cannot be a header. */
export function requestHeaders(service: ServiceEntry, headers: [string, string][]): Headers {
  const passed = new Headers(headers.filter(([name]) => !notPassedOn.test(name)));
  // Compressing makes sense on a slow line only, and the encryption between here and the app comes on top.
  passed.set('Accept-Encoding', 'identity');
  if (service.header) passed.set(service.header.name, service.header.value);
  return passed;
}

/**
 * Where a redirect leads, as the app can follow it: a path below the service, or somewhere else altogether. Services
 * name their real address there, which stays at home.
 */
function placeFor(location: string, asked: URL, address: string): string {
  if (!URL.canParse(location, asked.href)) return location;
  const { origin, pathname, search, hash, href } = new URL(location, asked);
  const base = new URL(address);
  const below = withoutSlash(base.pathname);
  if (origin !== base.origin || !pathname.startsWith(`${below}/`)) return href;
  return pathname.slice(below.length) + search + hash;
}

/** What the app gets. `asked` is where the answer comes from. */
export function answerHeaders(headers: Headers, asked: URL, address: string): [string, string][] {
  // A service may compress all the same. It is unpacked here, so length and encoding no longer fit.
  const unpacked = headers.has('Content-Encoding');
  return [...headers]
    .filter(
      ([name]) =>
        !notPassedBack.test(name) && !(unpacked && /^content-(encoding|length)$/i.test(name)),
    )
    .map(([name, value]) => [
      name,
      name.toLowerCase() === 'location' ? placeFor(value, asked, address) : value,
    ]);
}
