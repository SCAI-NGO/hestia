// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { createApp } from './app.ts';

test('the health check answers with the running version', async () => {
  const response = await createApp({ version: '1.2.3' }).request('/healthz');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', version: '1.2.3' });
});

test('an unknown path is not found', async () => {
  const response = await createApp({ version: '1.2.3' }).request('/nothing-here');
  expect(response.status).toBe(404);
});
