// SPDX-License-Identifier: AGPL-3.0-only

export interface Config {
  readonly dataDir: string;
  readonly publicUrl: URL;
  readonly port: number;
  readonly brandName: string;
  readonly behindProxy: boolean;
  readonly version: string;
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

  return {
    dataDir: read('HESTIA_DATA_DIR') ?? '/data',
    publicUrl: publicUrl(read('HESTIA_PUBLIC_URL')),
    port: Number(port),
    brandName: read('HESTIA_BRAND_NAME') ?? 'Hestia',
    behindProxy: behindProxy === 'true',
    version: read('HESTIA_VERSION') ?? '0.0.0-dev',
  };
}

// The messages never repeat the value: a URL can carry a password.
function publicUrl(value: string | undefined): URL {
  const url = value === undefined ? null : URL.parse(value);
  if (!url) throw new Error('HESTIA_PUBLIC_URL must be set to the address people open');
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('HESTIA_PUBLIC_URL must use https (http only for localhost and 127.0.0.1)');
  }
  if (value?.endsWith('/') && url.pathname === '/') {
    throw new Error('HESTIA_PUBLIC_URL must not end with a slash');
  }
  if (url.pathname !== '/') throw new Error('HESTIA_PUBLIC_URL must not have a path');
  // Compared as a whole, since a bare "?" or "#" leaves `search` and `hash` empty.
  if (url.href !== `${url.origin}/`) {
    throw new Error('HESTIA_PUBLIC_URL must be scheme, host and port only');
  }
  return url;
}
