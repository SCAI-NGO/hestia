// SPDX-License-Identifier: Apache-2.0
import { expect, test } from 'vitest';
import { bytes } from './components.tsx';

test.each([
  [0, '0 B'],
  [1023, '1023 B'],
  [1024, '1.0 KiB'],
  [1024 ** 2 - 1, '1.0 MiB'],
  [5 * 1024 ** 2, '5.0 MiB'],
  [2 * 1024 ** 3, '2.0 GiB'],
])('%i bytes read as %s', (count, words) => {
  expect(bytes(count)).toBe(words);
});
