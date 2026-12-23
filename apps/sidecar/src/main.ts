// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path';
import { loadNoise } from 'hestia-noise';
import { type Certificate, certificateFor } from './certificate.ts';
import { command, openControl } from './cli.ts';
import { readConfig } from './config.ts';
import { Line } from './line.ts';
import { type Options, readOptions } from './options.ts';
import { Store } from './store.ts';
import { Pages } from './ui.ts';

const day = 24 * 60 * 60_000;

/** For whoever starts the program: no stack, which says nothing to them. */
function giveUp(error: unknown): never {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

async function run(options: Options): Promise<void> {
  // The folder holds keys, and other programs of this computer have no business there.
  process.umask(0o077);
  const store = new Store(options.folder, options.config ? readConfig(options.config) : undefined);
  const readCertificate = () =>
    certificateFor(options.folder, {
      names: options.names,
      ...(options.certificate && { own: options.certificate }),
    });
  let certificate = await readCertificate();
  const line = new Line(store, await loadNoise());
  const pages = new Pages({
    store,
    line,
    fingerprint: () => certificate.fingerprint,
    setup: options,
    folder: join(import.meta.dir, '../web/dist'),
  });
  const control = openControl(options.folder, store, line);

  const serve = (place: { hostname: string; port: number }, tls?: Certificate) =>
    Bun.serve({
      ...place,
      ...(tls && { tls: { cert: tls.cert, key: tls.key } }),
      maxRequestBodySize: 64 * 1024,
      // Bun's own page would show the error to whoever asked.
      development: false,
      fetch: (request, server) =>
        pages.fetch(request, {
          secure: tls !== undefined,
          address: server.requestIP(request)?.address ?? '',
        }),
    });
  const plain = serve(options.http);
  let secure = serve(options.https, certificate);

  // Renewed in time, and a new one of one's own is taken without a restart.
  setInterval(async () => {
    try {
      const next = await readCertificate();
      if (next.fingerprint === certificate.fingerprint) return;
      const port = secure.port ?? options.https.port;
      await secure.stop(true);
      certificate = next;
      secure = serve({ ...options.https, port }, next);
      console.log(`New certificate, SHA-256 ${certificate.fingerprint}`);
    } catch (error) {
      console.error(`The certificate could not be renewed: ${(error as Error).message}`);
    }
  }, day);

  console.log('hestia-sidecar is running. Its pages:');
  console.log(`  on this computer       http://localhost:${plain.port}`);
  console.log(
    `  from your network      https://localhost:${secure.port}, with this computer's name`,
  );
  console.log('                         or address instead of localhost');
  console.log('The browser warns the first time. The certificate it shows must have this SHA-256:');
  console.log(`  ${certificate.fingerprint}`);
  if (pages.setupCode) console.log(`Setup code: ${pages.setupCode}`);
  if (store.locked) console.log('It waits for the password: open the pages and sign in.');

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, async () => {
      line.stop();
      await Promise.all([control, plain, secure].map((server) => server.stop(true)));
      process.exit(0);
    });
  }
}

try {
  const options = readOptions(process.env);
  const args = process.argv.slice(2);
  if (args.length === 0) await run(options);
  else {
    const { says, exit } = await command(options.folder, args);
    console.log(says);
    process.exit(exit);
  }
} catch (error) {
  giveUp(error);
}
