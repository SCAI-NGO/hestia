// SPDX-License-Identifier: AGPL-3.0-only
import { Forwarder } from 'hestia-net';
import { coreAt } from './core.ts';
import { ProxyServer } from './proxy.ts';

const proxy = new ProxyServer(
  coreAt(process.env.HESTIA_CORE_URL || 'http://core:8080'),
  new Forwarder(),
);
const server = Bun.serve({
  port: Number(process.env.HESTIA_PORT || 8080),
  // Bun would hang up on a target that thinks for longer than a few seconds.
  idleTimeout: 0,
  fetch: proxy.fetch,
  // Its own page would show the error, and with it perhaps an address.
  development: false,
  error: () => new Response(null, { status: 500 }),
});

setInterval(() => void proxy.check(), 30_000);

// The only thing it ever says: who calls what is nothing for a log.
console.log(`hestia-proxy listening on port ${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.stop(true);
    process.exit(0);
  });
}
