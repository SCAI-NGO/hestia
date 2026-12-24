// SPDX-License-Identifier: AGPL-3.0-only
// From the repository's root; the Dockerfile puts it where this path leads in the image.
import versionTxt from '../../../version.txt' with { type: 'text' };

export interface Config {
  readonly dataDir: string;
  readonly publicUrl: URL;
  readonly port: number;
  readonly brandName: string;
  readonly behindProxy: boolean;
  /** The largest blob an app may store. */
  readonly maxBlobBytes: number;
  /** What one person may store, unless an admin says otherwise. Undefined: as much as there is. */
  readonly spaceLimitBytes: number | undefined;
  /** What stays free on the disk, so that deleting, signing in and the server itself go on. 0: not looked at. */
  readonly diskReserveBytes: number;
  readonly homeLink: boolean;
  readonly proxy: boolean;
  /** Whether several people share this server: invitations, and a page for its admins. */
  readonly group: boolean;
  /** Where people go from Hestia's page, if the operator has named an app. */
  readonly appUrl: string | undefined;
  readonly version: string;
  /** Where to answer with metrics, if anywhere. */
  readonly metricsAt: { readonly hostname: string; readonly port: number } | undefined;
}

/** Reads the environment, and refuses at start what would only fail later. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  // Compose passes a variable that nobody set as an empty one.
  const read = (name: string) => env[name] || undefined;

  const port = read('HESTIA_PORT') ?? '8080';
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('HESTIA_PORT must be a port number, 1 to 65535');
  }
  const behindProxy = read('HESTIA_BEHIND_PROXY') ?? 'false';
  if (behindProxy !== 'true' && behindProxy !== 'false') {
    throw new Error('HESTIA_BEHIND_PROXY must be "true" or "false"');
  }

  const httpsOnly = read('HESTIA_HTTPS_ONLY') ?? 'false';
  if (httpsOnly !== 'true' && httpsOnly !== 'false') {
    throw new Error('HESTIA_HTTPS_ONLY must be "true" or "false"');
  }

  const maxBlobBytes = read('HESTIA_MAX_BLOB_BYTES') ?? String(1024 ** 3);
  if (!/^[1-9]\d{0,14}$/.test(maxBlobBytes)) {
    throw new Error('HESTIA_MAX_BLOB_BYTES must be a number of bytes, such as 1073741824');
  }

  const spaceLimit = read('HESTIA_SPACE_LIMIT_BYTES');
  if (spaceLimit !== undefined && !/^[1-9]\d{0,14}$/.test(spaceLimit)) {
    throw new Error('HESTIA_SPACE_LIMIT_BYTES must be a number of bytes, such as 10000000000');
  }
  const diskReserve = read('HESTIA_DISK_RESERVE_BYTES') ?? String(256 * 1024 ** 2);
  if (!/^\d{1,15}$/.test(diskReserve)) {
    throw new Error('HESTIA_DISK_RESERVE_BYTES must be a number of bytes, such as 268435456');
  }

  const homeLink = read('HESTIA_HOME_LINK') ?? 'on';
  if (homeLink !== 'on' && homeLink !== 'off') {
    throw new Error('HESTIA_HOME_LINK must be "on" or "off"');
  }

  const proxy = read('HESTIA_PROXY') ?? 'on';
  if (proxy !== 'on' && proxy !== 'off') {
    throw new Error('HESTIA_PROXY must be "on" or "off"');
  }

  const group = read('HESTIA_GROUP') ?? 'off';
  if (group !== 'on' && group !== 'off') {
    throw new Error('HESTIA_GROUP must be "on" or "off"');
  }

  return {
    dataDir: read('HESTIA_DATA_DIR') ?? '/data',
    publicUrl: publicUrl(read('HESTIA_PUBLIC_URL'), httpsOnly === 'true'),
    port: Number(port),
    brandName: read('HESTIA_BRAND_NAME') ?? 'Hestia',
    behindProxy: behindProxy === 'true',
    maxBlobBytes: Number(maxBlobBytes),
    spaceLimitBytes: spaceLimit === undefined ? undefined : Number(spaceLimit),
    diskReserveBytes: Number(diskReserve),
    homeLink: homeLink === 'on',
    proxy: proxy === 'on',
    group: group === 'on',
    appUrl: appUrl(read('HESTIA_APP_URL')),
    version: read('HESTIA_VERSION') ?? `${versionTxt.trim()}-source`,
    metricsAt: metricsAt(read('HESTIA_METRICS_LISTEN'), Number(port)),
  };
}

// Host and port both, so that nobody opens it to a network by leaving something out.
function metricsAt(value: string | undefined, ownPort: number): Config['metricsAt'] {
  if (value === undefined) return undefined;
  const [, bracketed, plain, digits] = /^(?:\[([\da-f:.]+)\]|([\w.-]+)):(\d+)$/i.exec(value) ?? [];
  const hostname = bracketed ?? plain;
  const port = Number(digits);
  if (!hostname || port < 1 || port > 65535) {
    throw new Error('HESTIA_METRICS_LISTEN must be an address and a port, such as 127.0.0.1:9464');
  }
  if (port === ownPort) throw new Error('HESTIA_METRICS_LISTEN needs a port of its own');
  return { hostname, port };
}

// It becomes a link, so nothing that a browser would run.
function appUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('HESTIA_APP_URL must be the address of an app, starting with https://');
  }
  return url.href;
}

// The messages never repeat the value: a URL can carry a password. Its origin cannot.
function publicUrl(value: string | undefined, httpsOnly: boolean): URL {
  const url = value === undefined ? null : URL.parse(value);
  if (!url) throw new Error('HESTIA_PUBLIC_URL must be set to the address people open');
  if (httpsOnly && url.protocol !== 'https:') {
    throw new Error('HESTIA_PUBLIC_URL must start with https:// on a server');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('HESTIA_PUBLIC_URL must use https (http only for localhost and 127.0.0.1)');
  }
  // Caddy takes the same text as its address, and reads a slash, a capital or a missing one differently from us.
  // Port 80 spelled out is the exception, as Compose always writes the port. Only a local address gets here with http.
  const withPort = url.protocol === 'http:' && !url.port ? `${url.origin}:80` : url.origin;
  if (value !== url.origin && value !== withPort) {
    throw new Error(`HESTIA_PUBLIC_URL must be exactly ${url.origin}`);
  }
  return url;
}
