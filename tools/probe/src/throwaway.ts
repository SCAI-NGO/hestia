// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Problem } from './connection.ts';

export interface Throwaway {
  readonly address: string;
  readonly metricsUrl: string;
  readonly setupToken: string;
  /** Ends the server and deletes its folder. */
  readonly stop: () => void;
}

/** Starts Hestia from this repository with an empty folder. Both go with `stop`, at the latest when this process ends. */
export async function startThrowaway(): Promise<Throwaway> {
  const dir = mkdtempSync(join(tmpdir(), 'hestia-probe-'));
  const [port, metricsPort] = freePorts();
  const address = `http://localhost:${port}`;
  const metricsAt = `127.0.0.1:${metricsPort}`;
  const server = Bun.spawn(
    [process.execPath, join(import.meta.dir, '../../../apps/core/src/main.ts')],
    {
      env: {
        PATH: process.env.PATH,
        HESTIA_PUBLIC_URL: address,
        HESTIA_PORT: String(port),
        HESTIA_DATA_DIR: dir,
        HESTIA_METRICS_LISTEN: metricsAt,
        HESTIA_GROUP: 'on',
      },
      stdout: 'pipe',
      stderr: 'inherit',
    },
  );
  const stop = () => {
    server.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  };
  process.on('exit', stop);
  let output = '';
  const decoder = new TextDecoder();
  for await (const chunk of server.stdout) {
    output += decoder.decode(chunk, { stream: true });
    const setupToken = /Setup token: (\S+)\n/.exec(output)?.[1];
    if (setupToken) {
      return { address, metricsUrl: `http://${metricsAt}/metrics`, setupToken, stop };
    }
  }
  stop();
  throw new Problem('The throwaway server did not start.');
}

function freePorts(): number[] {
  const listeners = [0, 0].map(() => Bun.serve({ port: 0, fetch: () => new Response() }));
  const ports = listeners.map(({ port }) => port ?? 0);
  for (const listener of listeners) void listener.stop(true);
  return ports;
}
