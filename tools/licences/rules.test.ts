// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test';
import {
  checksDependencies,
  expectedLicence,
  headerLicence,
  isApacheCompatible,
  type Licence,
  needsHeader,
} from './rules.ts';

describe('expected licence by path', () => {
  test.each<[string, Licence]>([
    ['apps/core/src/app.ts', 'AGPL-3.0-only'],
    ['tools/licences/check.ts', 'AGPL-3.0-only'],
    ['e2e/walk.spec.ts', 'AGPL-3.0-only'],
    ['packages/client/src/index.ts', 'Apache-2.0'],
    ['examples/notes/src/main.ts', 'Apache-2.0'],
    ['spikes/fetch-bridge/run.ts', 'Apache-2.0'],
  ])('%s is %s', (path, licence) => {
    expect(expectedLicence(path)).toBe(licence);
  });
});

describe('files that need a header', () => {
  test.each(['a.ts', 'a.tsx', 'a.css', 'a.html', 'a.sh', 'a.rs', 'apps/core/Dockerfile'])(
    '%s does',
    (path) => {
      expect(needsHeader(path)).toBe(true);
    },
  );

  test.each(['README.md', 'package.json', 'pnpm-lock.yaml', 'version.txt'])(
    '%s does not',
    (path) => {
      expect(needsHeader(path)).toBe(false);
    },
  );
});

describe('reading a header', () => {
  test('finds it on the first lines, whatever the comment style', () => {
    expect(headerLicence('// SPDX-License-Identifier: Apache-2.0\ncode')).toBe('Apache-2.0');
    expect(headerLicence('#!/bin/sh\n# SPDX-License-Identifier: AGPL-3.0-only\n')).toBe(
      'AGPL-3.0-only',
    );
    expect(headerLicence('<!doctype html>\n<!-- SPDX-License-Identifier: Apache-2.0 -->')).toBe(
      'Apache-2.0',
    );
  });

  test('does not count a mention further down', () => {
    expect(headerLicence('a\nb\nc\n// SPDX-License-Identifier: Apache-2.0')).toBeNull();
  });
});

describe('packages whose dependencies are checked', () => {
  test.each(['packages/client', 'examples/notes'])('%s is', (folder) => {
    expect(checksDependencies(folder)).toBe(true);
  });
  // The AGPL parts may use more, and the spikes ship nothing.
  test.each(['.', 'apps/core', 'spikes/noise-psk', 'tools'])('%s is not', (folder) => {
    expect(checksDependencies(folder)).toBe(false);
  });
});

describe('what an Apache-2.0 package may depend on', () => {
  test.each([
    'MIT',
    'ISC',
    '0BSD',
    'Apache-2.0',
    'OFL-1.1',
    'MIT OR GPL-3.0',
    '(LGPL-3.0-or-later OR Apache-2.0)',
  ])('%s is fine', (licence) => {
    expect(isApacheCompatible(licence)).toBe(true);
  });

  test.each([
    'AGPL-3.0-only',
    'LGPL-3.0-only',
    'MIT AND GPL-3.0',
    'Unknown',
    '',
    'SEE LICENSE IN X',
  ])('%p is refused', (licence) => {
    expect(isApacheCompatible(licence)).toBe(false);
  });
});
