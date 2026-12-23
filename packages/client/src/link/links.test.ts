// SPDX-License-Identifier: Apache-2.0
import { expect, test } from 'bun:test';
import { Frame, Services } from 'hestia-protocol';
import type { LinkConnection } from './connection.ts';
import { askAt } from './links.ts';

test('a home that is there but never answers is not waited for without end', async () => {
  const dropped: number[] = [];
  const silent = {
    add: () => 7,
    drop: (stream: number) => dropped.push(stream),
    mux: { post() {} },
  } as unknown as LinkConnection;
  const asking = askAt(silent, Frame.SERVICES, undefined, Services, 10);
  const code = await Promise.race([
    asking.then(
      () => 'answered',
      (error) => error.code,
    ),
    Bun.sleep(1000).then(() => 'still waiting'),
  ]);
  expect(code).toBe('unreachable');
  expect(dropped).toEqual([7]);
});
