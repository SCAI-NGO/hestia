// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, test, vi } from 'vitest';
import { readHomes } from './api.ts';

afterEach(() => vi.unstubAllGlobals());

test('an answer that breaks off is no answer, such as when the person leaves the page', async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"homes":'));
      controller.error(new TypeError('NetworkError'));
    },
  });
  vi.stubGlobal('fetch', async () => new Response(body));
  await expect(readHomes()).rejects.toMatchObject({ code: 'unreachable' });
});
