// SPDX-License-Identifier: AGPL-3.0-only
import { createApp } from './app.ts';

const server = Bun.serve({
  port: Number(process.env.HESTIA_PORT ?? 8080),
  // The image build stamps the version (apps/core/Dockerfile).
  fetch: createApp({ version: process.env.HESTIA_VERSION ?? '0.0.0-dev' }).fetch,
});

console.log(`hestia-core listening on port ${server.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.stop();
    process.exit(0);
  });
}
