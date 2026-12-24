// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test';
import versionTxt from '../../../version.txt' with { type: 'text' };
import { loadConfig } from './config.ts';

const url = { HESTIA_PUBLIC_URL: 'https://hestia.example' };

describe('the public URL', () => {
  test('needs a public URL', () => expect(() => loadConfig({})).toThrow('HESTIA_PUBLIC_URL'));
  test('refuses what is no URL', () =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'hestia.example' })).toThrow('HESTIA_PUBLIC_URL'));
  test('refuses http for anything but localhost', () =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'http://hestia.example' })).toThrow('https'));
  test.each(['http://localhost:8080', 'http://127.0.0.1'])('allows %s', (value) =>
    expect(loadConfig({ HESTIA_PUBLIC_URL: value }).publicUrl.protocol).toBe('http:'),
  );
  // Compose always writes the port, and with HESTIA_LOCAL_PORT=80 it is one that browsers leave out.
  test.each(['localhost', '127.0.0.1'])('allows http://%s:80', (host) =>
    expect(loadConfig({ HESTIA_PUBLIC_URL: `http://${host}:80` }).publicUrl.origin).toBe(
      `http://${host}`,
    ),
  );
  test('refuses port 80 written any other way', () =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'http://localhost:080' })).toThrow(
      'HESTIA_PUBLIC_URL must be exactly http://localhost',
    ));
  // Caddy takes the same text as its address and may read it differently from us.
  test.each([
    'https://hestia.example/',
    'https://hestia.example/x',
    'https:/hestia.example',
    'https:hestia.example',
    'https://Hestia.Example',
    'https://hestia.example:443',
    ' https://hestia.example',
    'https://hestia.example/?a=1',
    'https://hestia.example/#a',
    'https://someone:secret@hestia.example',
    'https://hestia.example/?',
    'https://hestia.example#',
  ])('refuses %s and says what to write', (value) =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: value })).toThrow(
      'HESTIA_PUBLIC_URL must be exactly https://hestia.example',
    ),
  );
  test('never repeats a password', () => {
    const value = 'https://someone:secret@hestia.example';
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: value })).not.toThrow('secret');
  });
  test('refuses localhost without https where only https will do', () => {
    const env = { HESTIA_PUBLIC_URL: 'http://localhost', HESTIA_HTTPS_ONLY: 'true' };
    expect(() => loadConfig(env)).toThrow('must start with https://');
  });
});

describe('the rest', () => {
  test('has defaults', () => {
    expect(loadConfig(url)).toEqual({
      dataDir: '/data',
      publicUrl: new URL('https://hestia.example'),
      port: 8080,
      brandName: 'Hestia',
      behindProxy: false,
      maxBlobBytes: 1_073_741_824,
      spaceLimitBytes: undefined,
      diskReserveBytes: 268_435_456,
      homeLink: true,
      proxy: true,
      group: false,
      appUrl: undefined,
      metricsAt: undefined,
      version: `${versionTxt.trim()}-source`,
    });
  });

  test('takes only whole numbers of bytes for the limits', () => {
    const both = { HESTIA_SPACE_LIMIT_BYTES: '5000', HESTIA_DISK_RESERVE_BYTES: '0' };
    expect(loadConfig({ ...url, ...both })).toMatchObject({
      spaceLimitBytes: 5000,
      diskReserveBytes: 0,
    });
    for (const name of ['HESTIA_SPACE_LIMIT_BYTES', 'HESTIA_DISK_RESERVE_BYTES']) {
      for (const value of ['10GB', '-1', '1.5']) {
        expect(() => loadConfig({ ...url, [name]: value })).toThrow(name);
      }
    }
    expect(() => loadConfig({ ...url, HESTIA_SPACE_LIMIT_BYTES: '0' })).toThrow('LIMIT');
  });

  test('refuses a word it does not know for the home link', () =>
    expect(() => loadConfig({ ...url, HESTIA_HOME_LINK: 'false' })).toThrow('"on" or "off"'));
  test('nor whether it has the proxy', () =>
    expect(() => loadConfig({ ...url, HESTIA_PROXY: 'false' })).toThrow('"on" or "off"'));

  test('nor whether it has a group', () =>
    expect(() => loadConfig({ ...url, HESTIA_GROUP: 'yes' })).toThrow('"on" or "off"'));

  test('takes the address of an app, which becomes a link', () => {
    const at = (value: string) => loadConfig({ ...url, HESTIA_APP_URL: value }).appUrl;
    expect(at('https://app.example/?hestia=https://hestia.example')).toBe(
      'https://app.example/?hestia=https://hestia.example',
    );
    for (const value of ['javascript:alert(1)', 'app.example', 'https://a:b@app.example']) {
      expect(() => at(value)).toThrow('HESTIA_APP_URL');
    }
  });

  test('takes what the environment says', () => {
    const config = loadConfig({
      ...url,
      HESTIA_DATA_DIR: '/tmp/x',
      HESTIA_PORT: '9000',
      HESTIA_BRAND_NAME: 'Synthetic Brand',
      HESTIA_BEHIND_PROXY: 'true',
      HESTIA_VERSION: '1.2.3',
      HESTIA_MAX_BLOB_BYTES: '5000',
    });
    expect(config).toMatchObject({
      dataDir: '/tmp/x',
      port: 9000,
      brandName: 'Synthetic Brand',
      behindProxy: true,
      maxBlobBytes: 5000,
      version: '1.2.3',
    });
  });

  // Compose passes a variable that nobody set as an empty one.
  test('reads an empty variable as unset', () =>
    expect(loadConfig({ ...url, HESTIA_PORT: '', HESTIA_BEHIND_PROXY: '' }).port).toBe(8080));

  test.each(['yes', 'TRUE', '1'])('refuses HESTIA_BEHIND_PROXY=%s', (value) =>
    expect(() => loadConfig({ ...url, HESTIA_BEHIND_PROXY: value })).toThrow('HESTIA_BEHIND_PROXY'),
  );

  test.each(['0', '65536', '80a', '8.5'])('refuses HESTIA_PORT=%s', (value) =>
    expect(() => loadConfig({ ...url, HESTIA_PORT: value })).toThrow('HESTIA_PORT'),
  );
});

describe('where the metrics are', () => {
  const at = (value?: string) => loadConfig({ ...url, HESTIA_METRICS_LISTEN: value }).metricsAt;
  test('nowhere, unless asked for', () => {
    expect(at()).toBeUndefined();
    expect(at('')).toBeUndefined();
  });
  test('at an address and a port', () => {
    expect(at('127.0.0.1:9464')).toEqual({ hostname: '127.0.0.1', port: 9464 });
    expect(at('[::1]:9464')).toEqual({ hostname: '::1', port: 9464 });
  });
  test.each([
    '9464',
    ':9464',
    '127.0.0.1',
    '127.0.0.1:0',
    '127.0.0.1:70000',
    'http://localhost:9464',
  ])('refuses %s', (value) => expect(() => at(value)).toThrow('HESTIA_METRICS_LISTEN must be'));
  test("refuses the server's own port", () =>
    expect(() => at('127.0.0.1:8080')).toThrow('a port of its own'));
});

test.each(['0', '-1', '1 GB', '1e9', '1.5'])('refuses %j as the largest blob', (value) =>
  expect(() => loadConfig({ ...url, HESTIA_MAX_BLOB_BYTES: value })).toThrow(
    'HESTIA_MAX_BLOB_BYTES',
  ),
);
