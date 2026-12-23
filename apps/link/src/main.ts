// SPDX-License-Identifier: AGPL-3.0-only
import { coreAt } from './core.ts';
import { Relay } from './relay.ts';

const relay = new Relay(coreAt(process.env.HESTIA_CORE_URL || 'http://core:8080'));
const server = Bun.serve({
  port: Number(process.env.HESTIA_PORT || 8080),
  fetch: relay.fetch,
  websocket: relay.websocket,
  // Bun's own page would show the error to whoever asked.
  development: false,
});

setInterval(() => relay.tick(), 25_000);
setInterval(() => void relay.check(), 30_000);

// The only thing it ever says: who connects, and when, is nothing for a log.
console.log(`hestia-link listening on port ${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.stop(true);
    process.exit(0);
  });
}
