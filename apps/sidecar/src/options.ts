// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Options {
  folder: string;
  /** With services that count instead of those entered in the pages. */
  config: string | undefined;
  https: { hostname: string; port: number };
  http: { hostname: string; port: number };
  /** Whether the pages without HTTPS answer to other computers. */
  plainHttp: boolean;
  /** Further names and addresses for the certificate made here. */
  names: string[];
  certificate: { cert: string; key: string } | undefined;
  inContainer: boolean;
}

/** Reads the environment. Throws with a message that names the variable. */
export function readOptions(env: Record<string, string | undefined>): Options {
  const get = (name: string) => env[`HESTIA_SIDECAR_${name}`]?.trim() || undefined;
  const yes = (name: string) => {
    const value = get(name);
    if (value === undefined || value === 'false') return false;
    if (value === 'true') return true;
    throw new Error(`HESTIA_SIDECAR_${name} is either true or false.`);
  };
  const place = (name: string, usual: string) => {
    const written = get(name) ?? usual;
    const [, hostname = '', port = ''] = /^(.+):(\d{1,5})$/.exec(written) ?? [];
    if (!hostname || Number(port) > 65_535) {
      throw new Error(`HESTIA_SIDECAR_${name} is an address and a port, such as ${usual}.`);
    }
    return { hostname: hostname.replace(/^\[(.*)\]$/, '$1'), port: Number(port) };
  };
  const [cert, key] = [get('CERT_FILE'), get('KEY_FILE')];
  if (!cert !== !key) {
    throw new Error('HESTIA_SIDECAR_CERT_FILE and HESTIA_SIDECAR_KEY_FILE go together.');
  }
  return {
    folder: get('DATA') ?? join(homedir(), '.local/share/hestia-sidecar'),
    config: get('CONFIG'),
    https: place('HTTPS', '0.0.0.0:7443'),
    http: place('HTTP', '127.0.0.1:7480'),
    plainHttp: yes('PLAIN_HTTP'),
    names: (get('NAMES') ?? '').split(/[\s,]+/).filter(Boolean),
    certificate: cert && key ? { cert, key } : undefined,
    // The first is Docker's, the second Podman's.
    inContainer: existsSync('/.dockerenv') || existsSync('/run/.containerenv'),
  };
}
