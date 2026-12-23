// SPDX-License-Identifier: AGPL-3.0-only
import { createApp } from './app.ts';
import { issueSetupToken } from './auth/setup-token.ts';
import { removeLeftovers } from './backup/backup.ts';
import { refuseHalfRestored } from './backup/restore.ts';
import { BlobStore } from './blobs/store.ts';
import { loadConfig } from './config.ts';
import { openControl } from './db/control.ts';
import { TenantPool } from './db/pool.ts';
import { tidy } from './db/tidy.ts';
import { Signals } from './events/signals.ts';
import { Metrics } from './http/metrics.ts';
import { deleteRemoved } from './people/removal.ts';

// The databases hold login and signing keys, and SQLite makes its files as readable as this allows.
process.umask(0o077);

const config = loadConfig(process.env);
refuseHalfRestored(config.dataDir);
const control = openControl(config.dataDir);
removeLeftovers(config.dataDir);
const tenants = new TenantPool(config.dataDir);
const signals = new Signals();
const metrics = config.metricsAt ? new Metrics({ config, tenants, signals }) : undefined;
const blobs = new BlobStore(config.dataDir, tenants);
// Before anybody can start an upload: what a crash or an abandoned upload has left.
blobs.cleanUp();
deleteRemoved({ control, tenants, blobs }, Date.now);
tidy(control, tenants, Date.now);
const app = createApp({ config, control, tenants, signals, blobs, metrics });

const server = Bun.serve({
  port: config.port,
  // In seconds: as long as the SDK waits for its records (timeoutMs in packages/client/src/api.ts). After Bun's own
  // ten, an upload that pauses on a bad line would end in a 502 from Caddy, which the browser hides from the app. Caddy
  // itself ends one that stands still for a minute.
  idleTimeout: 120,
  fetch: (request, listener) =>
    app.fetch(request, { address: listener.requestIP(request)?.address }),
});

// Well within the 60 seconds after which the SDK takes a silent line for dead (packages/client/src/events.ts).
setInterval(() => signals.tick(), 25_000);

setInterval(() => {
  blobs.endOldUploads();
  deleteRemoved({ control, tenants, blobs }, Date.now);
  tidy(control, tenants, Date.now);
}, 60 * 60_000);

console.log(`hestia-core listening on port ${server.port}`);
if (metrics && config.metricsAt) {
  Bun.serve({ ...config.metricsAt, fetch: (request) => metrics.answer(request) });
  console.log(
    `Metrics at port ${config.metricsAt.port}, without a password: keep it off the network`,
  );
}
const setupToken = issueSetupToken(control);
if (setupToken) console.log(`Setup token: ${setupToken}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    // Whoever is being served gets a moment. A request that hangs would hold this up for as long as idleTimeout, and
    // Docker kills after ten seconds, before the databases are closed.
    const patience = setTimeout(() => server.stop(true), 3000);
    // They would never end by themselves.
    signals.close();
    await server.stop();
    clearTimeout(patience);
    tenants.close();
    control.close();
    process.exit(0);
  });
}
