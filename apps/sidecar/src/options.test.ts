// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { readOptions } from './options.ts';

test('without settings, only the pages with HTTPS are in the network', () => {
  expect(readOptions({})).toMatchObject({
    https: { hostname: '0.0.0.0', port: 7443 },
    http: { hostname: '127.0.0.1', port: 7480 },
    plainHttp: false,
    names: [],
  });
});

test('reads what is set', () => {
  expect(
    readOptions({
      HESTIA_SIDECAR_DATA: '/data',
      HESTIA_SIDECAR_HTTPS: '10.0.0.5:8443',
      HESTIA_SIDECAR_HTTP: '[::1]:7480',
      HESTIA_SIDECAR_PLAIN_HTTP: 'true',
      HESTIA_SIDECAR_NAMES: 'cellar.example, 10.0.0.5',
      HESTIA_SIDECAR_CERT_FILE: '/c.pem',
      HESTIA_SIDECAR_KEY_FILE: '/c.key',
    }),
  ).toMatchObject({
    folder: '/data',
    https: { hostname: '10.0.0.5', port: 8443 },
    http: { hostname: '::1', port: 7480 },
    plainHttp: true,
    names: ['cellar.example', '10.0.0.5'],
    certificate: { cert: '/c.pem', key: '/c.key' },
  });
});

test.each([
  ['PLAIN_HTTP', 'yes'],
  ['HTTPS', '7443'],
  ['HTTP', 'localhost:99999'],
  ['CERT_FILE', '/c.pem'],
])('%s=%s is refused by name', (name, value) => {
  expect(() => readOptions({ [`HESTIA_SIDECAR_${name}`]: value })).toThrow(name);
});
