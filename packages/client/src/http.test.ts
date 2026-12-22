// SPDX-License-Identifier: Apache-2.0
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { sender } from './http.ts';

afterEach(() => mock.restore());

// Over a real connection, since it is `fetch` that has to give up.
test.each(['before the answer', 'in the middle of it'])(
  'a server that falls silent %s is unreachable after 30 seconds',
  async (when) => {
    const soon = AbortSignal.timeout(100);
    const timeout = spyOn(AbortSignal, 'timeout').mockReturnValue(soon);
    const silent = Bun.serve({
      port: 0,
      fetch: () =>
        when === 'before the answer'
          ? new Promise<Response>(() => {})
          : new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(9)) })),
    });
    try {
      const sending = sender(fetch)(silent.url.href, { method: 'GET' });
      expect(await sending.catch((error) => error)).toMatchObject({ code: 'unreachable' });
      expect(timeout).toHaveBeenCalledWith(30_000);
    } finally {
      await silent.stop(true);
    }
  },
  2000,
);
