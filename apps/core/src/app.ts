// SPDX-License-Identifier: AGPL-3.0-only
import { Hono } from 'hono';

export interface AppOptions {
  readonly version: string;
}

/** The core's HTTP interface, without a listening socket, so tests can call it directly. */
export function createApp({ version }: AppOptions): Hono {
  const app = new Hono();
  app.get('/healthz', (c) => c.json({ status: 'ok', version }));
  return app;
}
