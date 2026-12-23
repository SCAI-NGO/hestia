// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
import { beforeEach, expect, test } from 'vitest';
import { deviceOfThisTab, linkToDevice } from './device.ts';

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

test('a tab is device 1 unless it was opened as another', () => {
  expect(deviceOfThisTab()).toBe(1);
});

test('a tab opened as device 2 stays it on the way to Hestia and back', () => {
  history.replaceState(null, '', linkToDevice(2));
  expect(deviceOfThisTab()).toBe(2);
  // Hestia sends people back to the bare address, and the SDK reads the query.
  expect(location.search).toBe('');
  expect(deviceOfThisTab()).toBe(2);
});

test('leaves the answer of Hestia in the address alone', () => {
  history.replaceState(null, '', '/?code=a&state=b');
  expect(deviceOfThisTab()).toBe(1);
  expect(location.search).toBe('?code=a&state=b');
});

test.each(['0', '10', '-1', '1.5', 'x', ''])('"%s" is no device', (name) => {
  history.replaceState(null, '', `/?device=${name}`);
  expect(deviceOfThisTab()).toBe(1);
});
