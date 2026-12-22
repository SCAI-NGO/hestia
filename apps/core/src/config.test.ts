// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test';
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
  // Caddy takes the same value as its address and would then answer that one path only, everything else with nothing.
  test('refuses a slash at the end', () =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'https://hestia.example/' })).toThrow('slash'));
  test('refuses a public URL with a path', () =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: 'https://hestia.example/x' })).toThrow('path'));
  test.each([
    'https://hestia.example/?a=1',
    'https://hestia.example/#a',
    'https://someone:secret@hestia.example',
    'https://hestia.example/?',
    'https://hestia.example#',
  ])('refuses %s', (value) =>
    expect(() => loadConfig({ HESTIA_PUBLIC_URL: value })).toThrow('HESTIA_PUBLIC_URL'),
  );
});

describe('the rest', () => {
  test('has defaults', () => {
    expect(loadConfig(url)).toEqual({
      dataDir: '/data',
      publicUrl: new URL('https://hestia.example'),
      port: 8080,
      brandName: 'Hestia',
      behindProxy: false,
      version: '0.0.0-dev',
    });
  });

  test('takes what the environment says', () => {
    const config = loadConfig({
      ...url,
      HESTIA_DATA_DIR: '/tmp/x',
      HESTIA_PORT: '9000',
      HESTIA_BRAND_NAME: 'Synthetic Brand',
      HESTIA_BEHIND_PROXY: 'true',
      HESTIA_VERSION: '1.2.3',
    });
    expect(config).toMatchObject({
      dataDir: '/tmp/x',
      port: 9000,
      brandName: 'Synthetic Brand',
      behindProxy: true,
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
