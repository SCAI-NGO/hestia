// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { Flows } from './opaque.ts';

test('a flow can be taken once, within its time', () => {
  let time = 0;
  const flows = new Flows<string>(() => time);
  const [a, b] = [flows.add('a'), flows.add('b')];
  expect(flows.take(a)).toBe('a');
  expect(flows.take(a)).toBeNull();
  expect(flows.take('unknown')).toBeNull();
  time = 60_000;
  expect(flows.take(b)).toBeNull();
});

test('abandoned flows do not pile up', () => {
  let time = 0;
  const flows = new Flows<string>(() => time, 3);
  const first = flows.add('first');
  for (let i = 0; i < 3; i++) flows.add('x');
  expect(flows.size).toBe(3);
  expect(flows.take(first)).toBeNull();
  time = 60_000;
  flows.add('later');
  expect(flows.size).toBe(1);
});
